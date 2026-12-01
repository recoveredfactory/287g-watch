"""The geometry behind /interstates (#397, #404): packages/pipeline/data/interstates_geometry.json.

Run by hand when the Census files change (about once a year); the nightly pipeline joins ICE's list to its output
in build-interstates.ts, so a new agreement needs no geometry work.

  python -I interstates_geometry.py ROADS.shp BOUNDARIES.gpkg GAZETTEER_DIR CITIES.geojson OUT.json

  ROADS          TIGER/Line primary roads, e.g. tl_2024_us_primaryroads.shp from
                 https://www2.census.gov/geo/tiger/TIGER2024/PRIMARYROADS/tl_2024_us_primaryroads.zip
  BOUNDARIES     Census cartographic boundaries, all layers in one GeoPackage, e.g. cb_2024_us_all_500k.gpkg from
                 https://www2.census.gov/geo/tiger/GENZ2024/gpkg/cb_2024_us_all_500k.zip
  GAZETTEER_DIR  the 2023 gazetteer zips ingest.ts reads (counties, places, county subdivisions), from
                 https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2023_Gazetteer/
  CITIES         packages/web/static/us-cities.geojson

Needs geopandas, shapely 2, pyproj, numpy, pandas. Takes about three minutes.

What it does:
  - Interstates (RTTYP I) in the lower 48; each route's merged lines cut into ~3 km pieces.
  - Each piece is keyed by its state and the county, place and county subdivision whose polygon holds its midpoint.
    Consecutive pieces with the same key merge into one segment. Only units an agency can resolve to are kept: an
    agency's dot is a gazetteer internal point (ingest.ts), and a point shared by two units belongs to the first of
    county, place, county subdivision, as in the post's analysis.
  - Each segment's position along its route (metres), for the unfolded strip: the route's longest path (two Dijkstra
    passes), with hops between nodes every 5 km so divided carriageways connect. Separate pieces of one route (I-76
    east and west) sit end to end with a gap between.
  - Cities near each route, at their position along it; each state's bounding box.
  - Geometry in lon/lat (1e-4 degree integers, delta-coded), simplified at 30 m.
"""
import csv, io, sys, json, heapq, zipfile, warnings
from datetime import date

warnings.filterwarnings("ignore")
import geopandas as gpd, numpy as np, pyogrio
from shapely.geometry import LineString, Point
from shapely.ops import linemerge, substring
from shapely import STRtree
from pyproj import Transformer

ROADS, GPKG, GAZ, CITIES, OUT = sys.argv[1:6]
SIMPLIFY = 30  # metres
Q = 1e4  # stored coordinate steps per degree
GAP = 400  # 100 m units between separate pieces of a route on the strip
SNAP = 300  # metres: line ends this close are one node
HOP = 2500  # metres: line ends this close are joined for measuring
PIECE = 3000  # metres
OFF48 = {"AK", "HI", "PR", "GU", "VI", "MP", "AS"}
to_ll = Transformer.from_crs(5070, 4326, always_xy=True).transform


# ── which units an agency can resolve to ───────────────────────────────────────
def gazetteer(fn):
    with zipfile.ZipFile(f"{GAZ}/{fn}") as z:
        txt = z.read(next(n for n in z.namelist() if n.endswith(".txt"))).decode("latin-1")
    r = csv.reader(io.StringIO(txt), delimiter="\t")
    hdr = [h.strip() for h in next(r)]
    i = {h: n for n, h in enumerate(hdr)}
    for row in r:
        yield row[i["GEOID"]].strip(), float(row[i["INTPTLAT"]]), float(row[i["INTPTLONG"]].strip())


KINDS = [("county", "c", "2023_Gaz_counties_national.zip"), ("place", "p", "2023_Gaz_place_national.zip"),
         ("cousub", "s", "2023_Gaz_cousubs_national.zip")]
point_of, owner = {}, {}
for kind, code, fn in KINDS:
    for geoid, lat, lng in gazetteer(fn):
        point_of[(code, geoid)] = (lat, lng)
        owner.setdefault((lat, lng), (code, geoid))
county_points = sorted(p for (code, _), p in point_of.items() if code == "c")


def layer(name):
    g = pyogrio.read_dataframe(GPKG, layer=name, columns=["geoid", "stusps"])
    g.geometry = g.geometry.force_2d()
    return g.to_crs(5070)


states = layer("cb_2024_us_state_500k")
l48 = states[~states.stusps.isin(OFF48)].reset_index(drop=True)
units = []  # (code, geoid, geometry)
for kind, code, _ in KINDS:
    g = layer(f"cb_2024_us_{kind}_500k")
    g = g[~g.stusps.isin(OFF48)]
    for geoid, geom in zip(g.geoid, g.geometry):
        p = point_of.get((code, geoid))
        if p and owner.get(p) == (code, geoid):
            units.append((code, geoid, geom))
utree = STRtree([u[2] for u in units])
stree = STRtree(list(l48.geometry))
scodes = list(l48.stusps)
print("units an agency can resolve to:", len(units), flush=True)

rd = gpd.read_file(ROADS).to_crs(5070)
rd = rd[rd.RTTYP == "I"].copy()
rd["route"] = rd.FULLNAME.str.replace(r"^I- ?", "I-", regex=True).str.extract(r"^(I-\d+)")[0]
rd = rd.dropna(subset=["route"])
rd = rd[rd.intersects(l48.union_all())]
cities = gpd.read_file(CITIES).to_crs(5070)


# ── measuring along a route (the post's method) ────────────────────────────────
def enc(geom):
    """lon/lat, 1e-4 degree integers, first point absolute and the rest as deltas."""
    g = geom.simplify(SIMPLIFY)
    xs, ys = to_ll(*np.array(g.coords).T)
    qx, qy = np.round(xs * Q).astype(int), np.round(ys * Q).astype(int)
    out = [int(qx[0]), int(qy[0])]
    for i in range(1, len(qx)):
        dx, dy = int(qx[i] - qx[i - 1]), int(qy[i] - qy[i - 1])
        if dx or dy:
            out += [dx, dy]
    return out


def dijkstra(adj, src):
    dist, prev = {src: 0.0}, {}
    pq = [(0.0, src)]
    while pq:
        dd, u = heapq.heappop(pq)
        if dd > dist[u]:
            continue
        for v, w, e in adj[u]:
            nd = dd + w
            if nd < dist.get(v, float("inf")):
                dist[v], prev[v] = nd, (u, e)
                heapq.heappush(pq, (nd, v))
    return dist, prev


def walk(prev, a, b):
    out, v = [], b
    while v != a:
        u, e = prev[v]
        out.append((u, v, e))
        v = u
    return out[::-1]


def chain(lines, steps, ends):
    coords = []
    for u, v, e in steps:
        c = list(lines[e].coords)
        if ends[e][0] != u:
            c = c[::-1]
        coords += c if not coords else c[1:]
    return LineString(coords)


def reference(lines, axis):
    """The route's measuring line(s): [(LineString, start offset in 100 m)], ordered along the route's axis."""
    lines = [substring(ln, ln.length * i / n, ln.length * (i + 1) / n)
             for ln in lines for n in [max(1, int(ln.length // 5000))] for i in range(n)]
    pts = []
    for ln in lines:
        pts += [ln.coords[0], ln.coords[-1]]
    parent = list(range(len(pts)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    ptree = STRtree([Point(p) for p in pts])
    for i, p in enumerate(pts):
        for j in ptree.query(Point(p).buffer(SNAP)):
            ri, rj = find(i), find(int(j))
            if ri != rj:
                parent[ri] = rj
    ends = [(find(2 * k), find(2 * k + 1)) for k in range(len(lines))]
    # hops between nearby nodes: without them, where a divided highway's carriageways never meet, the longest path
    # runs out one carriageway and back the other
    roots = sorted({r for e in ends for r in e})
    rtree = STRtree([Point(pts[r]) for r in roots])
    for r in roots:
        for j in rtree.query(Point(pts[r]).buffer(HOP)):
            r2 = roots[int(j)]
            if r2 > r:
                lines.append(LineString([pts[r], pts[r2]]))
                ends.append((r, r2))
    adj = {}
    for e, (u, v) in enumerate(ends):
        w = lines[e].length
        adj.setdefault(u, []).append((v, w, e))
        adj.setdefault(v, []).append((u, w, e))
    seen, comps = set(), []
    for n0 in adj:
        if n0 in seen:
            continue
        dist, _ = dijkstra(adj, n0)
        seen |= set(dist)
        a = max(dist, key=dist.get)
        dist, prev = dijkstra(adj, a)
        b = max(dist, key=dist.get)
        steps = walk(prev, a, b)
        if not steps:  # a closed ring whose ends snap together
            comps.append(max((lines[e] for e, (u, _) in enumerate(ends) if u in dist), key=lambda ln: ln.length))
            continue
        path = chain(lines, steps, ends)
        c0, c1 = np.array(path.coords[0]), np.array(path.coords[-1])
        if (c1 - c0) @ axis < 0:
            path = LineString(path.coords[::-1])
        comps.append(path)
    # stray bits under 5 km get measured onto the nearest real piece, unless the route is nothing but stray bits
    comps = [p for p in comps if p.length >= 5000] or [max(comps, key=lambda p: p.length)]
    comps.sort(key=lambda p: np.array(p.coords[0]) @ axis)
    out, off = [], 0
    for p in comps:
        out.append((p, off))
        off += round(p.length / 100) + GAP
    return out


def measure(refs, geom):
    """Start and end along the route, in metres."""
    mid = geom.interpolate(0.5, normalized=True)
    p, off = min(refs, key=lambda r: r[0].distance(mid))
    a, b = p.project(Point(geom.coords[0])), p.project(Point(geom.coords[-1]))
    return round(off * 100 + min(a, b)), round(off * 100 + max(a, b))


used = {}


def uidx(j):
    if j not in used:
        used[j] = len(used)
    return used[j]


routes = []
for route, grp in rd.groupby("route"):
    g = grp.geometry.union_all()
    g = linemerge(g) if g.geom_type == "MultiLineString" else g
    lines = list(getattr(g, "geoms", [g]))
    num = int(route.split("-")[1])
    axis = np.array([1.0, 0.0]) if num % 2 == 0 else np.array([0.0, 1.0])
    segs = []
    for li, line in enumerate(lines):
        L = line.length
        n = max(1, round(L / PIECE))
        cur = None
        for i in range(n):
            a, b = L * i / n, L * (i + 1) / n
            mid = line.interpolate((a + b) / 2)
            hits = utree.query(mid, predicate="within")
            sh = stree.query(mid, predicate="within")
            s = scodes[sh[0]] if len(sh) else None
            key = (s, tuple(sorted(int(j) for j in hits)))
            if cur and cur["key"] == key:
                cur["b"] = b
            else:
                if cur:
                    segs.append(cur)
                cur = dict(key=key, a=a, b=b, line=li)
        if cur:
            segs.append(cur)
    keep = [sg for sg in segs if sg["key"][0] is not None]
    if not keep:
        continue
    refs = reference(lines, axis)
    out = []
    for sg in keep:
        s, hits = sg["key"]
        geom = substring(lines[sg["line"]], sg["a"], sg["b"])
        m0, m1 = measure(refs, geom)
        out.append([s, round(sg["b"] - sg["a"]), sg["line"], [uidx(j) for j in hits], m0, m1, enc(geom)])
    # state order along the route, by each state's length-weighted position on the strip
    pos = {}
    for sg in out:
        w = max(sg[1], 1)
        q = pos.setdefault(sg[0], [0.0, 0.0])
        q[0] += w * (sg[4] + sg[5]) / 2
        q[1] += w
    states = sorted(pos, key=lambda k: pos[k][0] / pos[k][1])
    total = refs[-1][1] + round(refs[-1][0].length / 100)
    pieces = [[off, off + round(p.length / 100)] for p, off in refs]
    near = []
    for c in cities.itertuples():
        p, off = min(refs, key=lambda r: r[0].distance(c.geometry))
        if p.distance(c.geometry) < 8000:
            near.append([off + round(p.project(c.geometry) / 100), c.name, int(c.rank), int(c.pop)])
    near.sort()
    bb = grp.to_crs(4326).total_bounds
    routes.append(dict(r=route, n=num, states=states, len=total, pieces=pieces, cities=near,
                       bbox=[round(float(v), 3) for v in bb], segs=out))
    print(route, len(out), "segments", len(refs), "pieces", round(total / 10), "km strip", flush=True)

routes.sort(key=lambda r: r["n"])
unit_rows = [None] * len(used)
for j, k in used.items():
    code, geoid, _ = units[j]
    lat, lng = point_of[(code, geoid)]
    unit_rows[k] = [code, geoid, lat, lng]
boxes = {r.stusps: [round(float(v), 3) for v in r.geometry.bounds] for r in l48.to_crs(4326).itertuples()}
doc = dict(
    v=2,
    built=date.today().isoformat(),
    sources=dict(roads="Census Bureau TIGER/Line 2024 primary roads", roads_year=2024,
                 boundaries="Census Bureau cartographic boundaries 2024 (1:500,000)",
                 gazetteer="Census Bureau 2023 gazetteer"),
    q=Q,
    unit_cols=["kind (c county, p place, s county subdivision)", "geoid", "gazetteer lat", "gazetteer lng"],
    seg_cols=["state", "len_m", "line", "units", "m0_m", "m1_m", "lonlat_1e-4_delta"],
    units=unit_rows,
    county_points=[[lat, lng] for lat, lng in county_points],
    state_boxes=boxes,
    routes=routes,
)
json.dump(doc, open(OUT, "w"), separators=(",", ":"))
print("units", len(unit_rows), "routes", len(routes), "segments", sum(len(r["segs"]) for r in routes))
