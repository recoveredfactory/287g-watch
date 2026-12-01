// The layered graphic in the recoveredfactory.net post (287g-interstates), in 287(g) Watch's Task Force blue: a
// stretch thickens and darkens as agreements stack on it. One agreement is the site's own Task Force color
// (MODEL_COLORS), two and three step darker; width carries the count too. Validated 11/19 on the land color:
// adjacent steps ΔE 16.7+ normal vision, 15.8+ under CVD.
export const RAMP = ["#59A7E6", "#2E70B8", "#173F6B"] as const;
// Uncovered interstates: light enough to sit back from the lightest blue (ΔE 16.9; the darker road gray was 12).
export const NONE = "#C3C9CF";
export const rampFor = (n: number) => (n <= 0 ? NONE : RAMP[Math.min(n, 3) - 1]);
// The big number and other text in the ramp's hue: 4.9:1 on the page.
export const TEXT_BLUE = RAMP[1];
