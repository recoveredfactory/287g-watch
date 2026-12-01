import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergeState, READERS, type Sheriff } from './sheriffs.ts'

test('each state reader returns county and name from its own markup (#446)', () => {
  assert.deepEqual(READERS.SC.read('<path data-county="Aiken" aria-label="Aiken County, Sheriff Marty Sawyer"></path><path aria-label="Colleton County, Sheriff G.L. &#8220;Buddy&#8221; Hill, Jr."></path><path aria-label="Williamsburg County, Interim Sheriff Clemson Wright, Jr."></path>'), [
    { county: 'Aiken', name: 'Marty Sawyer' },
    { county: 'Colleton', name: 'G.L. "Buddy" Hill, Jr.' },
    { county: 'Williamsburg', name: 'Clemson Wright, Jr.', note: 'interim' },
  ])
  assert.deepEqual(READERS.WV.read('<p><strong>Barbour County Sheriff</strong> Brett Carpenter</p><p>Website: Sheriff -Barbour County</p><p>Berkeley County Sheriff Robert A. &#8220;Rob&#8221; Blair</p><p>Lincoln County Sheriff Harvey Scites (Appointed August 27, 2025)</p>'), [
    { county: 'Barbour', name: 'Brett Carpenter' },
    { county: 'Berkeley', name: 'Robert A. "Rob" Blair' },
    { county: 'Lincoln', name: 'Harvey Scites', note: 'appointed august 27, 2025' },
  ])
  assert.deepEqual(READERS.TN.read('<h2>Sheriff Directory</h2><h6>Russell Barker</h6><h6>Anderson County</h6><h6>101 SOUTH MAIN ST. CLINTON, TN 37716</h6><h6>(865) 457-6210</h6><h6>Hunter Fowler</h6><h6>Fentress</h6><h6>PO BOX 1, JAMESTOWN, TN 38556</h6>'), [
    { county: 'Anderson', name: 'Russell Barker' },
    { county: 'Fentress', name: 'Hunter Fowler' },
  ])
  assert.deepEqual(READERS.FL.read('<h2 class="card:post::heading">Sheriff Grady Judd</h2>\n   <div class="card:post::role">Polk</div><h2 class="card:post::heading">Sheriff Homer &#8220;Gator&#8221; DeLoach III</h2> <div class="card:post::role">Putnam</div><h2 class="card:post::heading">Interim Sheriff Jane Roe</h2><div class="card:post::role">St. Johns</div><h2 class="card:post::heading">Our Staff</h2><div class="card:post::role">Tallahassee</div>'), [
    { county: 'Polk', name: 'Grady Judd' },
    { county: 'Putnam', name: 'Homer "Gator" DeLoach III' },
    { county: 'St. Johns', name: 'Jane Roe', note: 'interim' },
  ])
  assert.deepEqual(READERS.GA.read('<tr><td colspan="2"><strong>County</strong></td><td><strong>Sheriff</strong></td></tr><tr><td colspan="2">APPLING</td><td>Sheriff Mark Melton</td><td>560 Barnes Street</td></tr><tr><td colspan="2">BEN HILL</td><td>Sheriff Lee Cone</td></tr><tr><td colspan="2">TOWNS</td><td></td><td>48 River Street</td></tr>'), [
    { county: 'Appling', name: 'Mark Melton' },
    { county: 'Ben Hill', name: 'Lee Cone' },
  ])
  assert.deepEqual(READERS.TX.read('<p><strong>Anderson County</strong><br />Sheriff Rudy Flores<br />1200 E. Lacy</p><p><strong>Bexar County</strong><br />Sheriff&nbsp;Javier Salazar<br /></p><p><strong>De Witt County</strong><br />\nSheriff Carl Bowen<br /></p>'), [
    { county: 'Anderson', name: 'Rudy Flores' },
    { county: 'Bexar', name: 'Javier Salazar' },
    { county: 'De Witt', name: 'Carl Bowen' },
  ])
  assert.deepEqual(READERS.MO.read(JSON.stringify([
    { name: "Adair County Sheriff's Office", ceo_name: 'Jason Lene', ceo_title: 'Sheriff', county_name: 'ADAIR', agency_type: 'County' },
    { name: 'St Louis County Police Department', ceo_name: 'Juan Cox', ceo_title: 'Chief', county_name: 'ST. LOUIS', agency_type: 'County' },
    { name: "St Louis City Sheriff's Office", ceo_name: 'John Hayden', ceo_title: 'Sheriff', county_name: 'ST. LOUIS CITY', agency_type: 'County' },
    { name: 'Kirksville Police Department', ceo_name: 'Pat Doe', ceo_title: 'Chief', county_name: 'ADAIR', agency_type: 'Municipal' },
  ])), [
    { county: 'ADAIR', name: 'Jason Lene' },
    { county: 'ST. LOUIS CITY', name: 'John Hayden' },
  ])
  assert.deepEqual(READERS.OK.read(JSON.stringify({ query: { data: [{ county: 'Adair', fName: 'Jason', lName: 'Ritchie' }, { county: 'Alfalfa', fName: 'Gary', lName: '' }] } })), [{ county: 'Adair', name: 'Jason Ritchie' }])
  const card = (parish: string, first: string) => `<article class="directorist-listing-single x"><h2 class="directorist-listing-title"><a href="#">${parish}</a></h2><ul><li class="directorist-listing-card-text"><i></i>${first}</li><li>337.788.8700</li></ul></article>`
  assert.deepEqual(READERS.LA.read(card('ACADIA PARISH', 'Sheriff K. P. Gibson') + card('RICHLAND PARISH', 'Neal G. Harwell') + card('VACANT PARISH', '318.555.0100')), [
    { county: 'ACADIA PARISH', name: 'K. P. Gibson' },
    { county: 'RICHLAND PARISH', name: 'Neal G. Harwell' },
  ])
  assert.deepEqual(READERS.MS.read([
    '                     ADAMS COUNTY',
    'Circuit Clerk. .......................... Eva J. Givens. .................... 115 S. Wall St., Natchez 39120. ......601-446-6326',
    'Sheriff. ................................... Travis Lamont Patten. ....... 306 State St., Natchez 39120.........601-442-2752',
    '                     BOLIVAR COUNTY',
    'Sheriff',
    '     First Judicial..............................Kelvin Williams, Sr....................... P.O. Box 157, Rosedale 38769. ....662-759-3536',
    '     Second Judicial.........................Kelvin Williams, Sr....................... P.O. Box 539, Cleveland 38732. ....662-843-5378',
    'Supervisors',
    '     District 1...................................Jacorius O. Liner.......................... P.O. Box 698, Cleveland 38732',
    '                     JONES COUNTY',
    'Sheriff',
    '    First and Second Judicial. .........Joe Berlin. ................................... P.O. Box 185, Laurel 39441......',
    '                     JEFFERSON COUNTY',
    ' Sheriff. ...........................................James E. Bailey, Sr. ...................... P.O. Box 218, Fayette 39069......',
    '                     ADAMS COUNTY',
    'Sheriff. ................................... Someone Else. ....... 1 Main St.........',
  ].join('\n')), [
    { county: 'ADAMS', name: 'Travis Lamont Patten' },
    { county: 'BOLIVAR', name: 'Kelvin Williams, Sr.' },
    { county: 'JONES', name: 'Joe Berlin' },
    { county: 'JEFFERSON', name: 'James E. Bailey, Sr.' },
  ])
  assert.deepEqual(READERS.NC.read('<script>\nvar sheriffs = [{"county":"Alamance","name":"Sheriff Terry S. Johnson"},{"county":"Davie","name":"Sheriff\\u00a0JD Hartman"},{"county":"Duplin","name":"Vacant"},{"county":"Person","name":"Sheriff Jason &#8220;Skeet&#8221; Wilborn"}];\n</script>'), [
    { county: 'Alamance', name: 'Terry S. Johnson' },
    { county: 'Davie', name: 'JD Hartman' },
    { county: 'Person', name: 'Jason "Skeet" Wilborn' },
  ])
  assert.deepEqual(READERS.AL.read('[{\\"title\\":\\"Autauga County\\",\\"jobtitle\\":\\"Mark Harrell (R) \\",\\"phone\\":\\"x\\"},{\\"title\\":\\"Choctaw County  \\",\\"jobtitle\\":\\"Scott Lolley (D)\\"}]'), [
    { county: 'Autauga', name: 'Mark Harrell' },
    { county: 'Choctaw', name: 'Scott Lolley' },
  ])
  const ky = (county: string, name: string, office: string) => `<div class="col-12 py-1 official-county-name"><span class="title-county-name-all fs-xl" style="display: none;">${county} County</span></div><div class="col-12 official-name"><h3>${name}</h3></div><div class="col-12 official-title">\n  ${office}\n</div>`
  assert.deepEqual(READERS.KY.read(ky('Adair', 'Gary  Roy ', 'County Sheriff') + ky('Allen', 'Pat Clerk', 'County Clerk')), [{ county: 'Adair', name: 'Gary Roy' }])
  const ar = (county: string, body: string) => `<html><head><title>${county} | Association of Arkansas Counties</title></head><body>${body}</body></html>`
  assert.deepEqual(READERS.AR.read(ar('Pulaski', '<p><strong>County Clerk</strong>/<strong>Circuit Clerk</strong><br />Terri Hollingsworth<br /></p><p><strong>County Sheriff</strong><br />\nEric Higgins<br />Phone:</p>') + ar('Hot Spring', '<p><strong>Sheriff/Collector</strong><br />Mike Cash<br /></p>')), [
    { county: 'Pulaski', name: 'Eric Higgins' },
    { county: 'Hot Spring', name: 'Mike Cash' },
  ])
  assert.deepEqual(READERS.KS.read('county\tname\tcopied\nAllen County\tBryan Murphy\t2026-11-23\nAnderson\tJane Doe, Jr.\t2026-11-23\nAtchison\t\t2026-11-23\nBarber\tNo Date\t\n'), [
    { county: 'Allen', name: 'Bryan Murphy', retrieved: '2026-11-23' },
    { county: 'Anderson', name: 'Jane Doe, Jr.', retrieved: '2026-11-23' },
  ])
})

test('a read that comes back short keeps the previous names instead of dropping the rest', () => {
  const s = (county: string): Sheriff => ({ state: 'SC', county, county_fips: '45001', name: 'X', source_url: 'u', retrieved: '2026-11-22' })
  const previous = ['A', 'B', 'C', 'D', 'E'].map(s)
  assert.deepEqual(mergeState([s('A'), s('B')], previous), { sheriffs: previous, kept: true })
  assert.equal(mergeState(['A', 'B', 'C', 'D'].map(s), previous).kept, false)
  assert.equal(mergeState([s('A')], []).kept, false)
})
