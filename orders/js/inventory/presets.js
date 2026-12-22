/**
 * What was in the shop last time (Shop Chemical Inventory, Oct 1 2026), as ready-made items: "Count a shelf" lists them
 * so whoever does the first count only types how many there are, and "+ Add item" suggests them. `last` is how many
 * there were then, shown as a hint and never used as stock. Change this list any time; it doesn't touch what's in inventory.
 *
 * This file is public, like the rest of the site's code: item names only, nothing private.
 */
const LIST = [
  { place: 'Yellow Chemical Cabinet', category: 'Adhesives & Epoxies', items: [
    { name: 'Loctite EA 9430 adhesive resin (8.1 lb)', last: 'almost none', brand: 'Loctite' },
    { name: 'Loctite EA 9430 adhesive hardener (6 oz)', last: 1, brand: 'Loctite' },
    { name: 'Loctite EA 9430 adhesive resin (1.63 lb)', last: 1, brand: 'Loctite' },
    { name: 'Instant bond accelerator spray (11.6 oz)', last: 1, unit: 'can' },
    { name: 'Loctite PL 3X stronger adhesive premium (10 oz)', last: 8, brand: 'Loctite' },
    { name: 'Loctite PL 3X stronger adhesive premium (28 oz)', last: 8.5, brand: 'Loctite' },
    { name: '3M Scotch-Weld epoxy adhesive DP 460 (off-white) (13.5 fl oz)', last: 1, brand: '3M' },
    { name: '3M Scotch-Weld structural adhesive DP 420 NS (black) (1.69 oz)', last: 1, brand: '3M' },
  ] },
  { place: 'Yellow Chemical Cabinet', category: 'Fillers & Fairing Compounds', items: [
    { name: 'Feather Rite lightweight autobody filler (102 fl oz)', last: 1, brand: 'Feather Rite' },
    { name: 'Bondi body filler - filler (with 2.75 oz hardener) (7 lb)', last: 1, brand: 'Bondi', notes: 'Hardener: 2.75 oz' },
    { name: 'Bondi body filler - filler (with 0.5 oz hardener) (14 oz)', last: 1, brand: 'Bondi', notes: 'Hardener: 0.5 oz' },
    { name: 'West System 406 colloidal silica adhesive filler (5.5 oz)', last: 2, brand: 'West System' },
    { name: 'West System 403 microfibers adhesive filler (20 oz)', last: 1, brand: 'West System' },
    { name: 'Total Boat TotalFair epoxy fairing compound - Part A (1/2 gal)', last: 2, brand: 'Total Boat' },
    { name: 'Total Boat TotalFair epoxy fairing compound - Part B (1/2 gal)', last: 2, brand: 'Total Boat' },
    { name: 'Spackle', last: 'not counted' },
  ] },
  { place: 'Yellow Chemical Cabinet', category: 'Hardeners & Catalysts', items: [
    { name: 'MEKP-925 Hardener Catalyst 1163 Part B', last: 11, brand: 'MEKP-925' },
    { name: '69 methyl ethyl ketone peroxide (1 oz)', last: 2, brand: 'Fibreglast' },
    { name: 'JB Weld cream hardener, universal blue (2.75 oz)', last: 5, brand: 'JB Weld' },
    { name: 'Cream hardener (0.1 oz)', last: 1, brand: 'JB Weld' },
  ] },
  { place: 'Yellow Chemical Cabinet', category: 'Lubricants & Fluids', items: [
    { name: 'WD-40 spray (12 oz)', last: 3, unit: 'can', brand: 'WD-40' },
    { name: 'Automotive multi-vehicle high-temp red grease (16 oz)', last: 1 },
    { name: 'Pure Guard synthetic motor vehicle brake fluid DOT 3 (12 oz)', last: 1, brand: 'Pure Guard' },
  ] },
  { place: 'Yellow Chemical Cabinet', category: 'Primers & Coatings', items: [
    { name: 'Whitaker Q-Cell (1 gal)', last: 0.17, brand: 'Whitaker' },
    { name: 'Duratec 707-019 Styroshield primer (1 gal)', last: 1, brand: 'Duratec' },
  ] },
  { place: 'Yellow Chemical Cabinet', category: 'Release Agents & Mold Polish', items: [
    { name: 'Rexco Partall paste #2 (7 lb)', last: 1, brand: 'Rexco' },
    { name: 'Rexco Partall film #10 (1 gal)', last: 0.33, brand: 'Rexco' },
    { name: 'Fibreglast 13 PVA release film (1 gal)', last: 1, brand: 'Fibreglast' },
    { name: 'Fibreglast 1103 mold polish - Step 2 (5 lb)', last: 1.5, brand: 'Fibreglast' },
    { name: 'Fibreglast 1102 mold polish - Step 1 (5 lb)', last: 1, brand: 'Fibreglast' },
  ] },
  { place: 'Yellow Chemical Cabinet', category: 'Solvents, Cleaners & Acids', items: [
    { name: 'Klean-Strip muriatic acid (etches concrete) (1 gal)', last: 1, brand: 'Klean-Strip' },
    { name: 'Klean-Strip odorless mineral spirits (ultra-low odor) (1 gal)', last: 2, brand: 'Klean-Strip' },
  ] },
  { place: 'Rest of Shop', category: 'Finishing Coats', items: [
    { name: 'Famowood Glaze Coat high-gloss finish, crystal clear - Side B hardener (16 fl oz)', last: 1, brand: 'Famowood' },
    { name: 'Famowood Glaze Coat high-gloss finish, crystal clear - Side A resin (16 fl oz)', last: 1, brand: 'Famowood' },
  ] },
  { place: 'Rest of Shop', category: 'Gelcoat', items: [
    { name: 'Fiberglass Supply Depot tooling gelcoat (orange) (1 qt)', last: 1, brand: 'Fiberglass Supply Depot' },
    { name: 'Fiberglass Supply Depot tooling gelcoat (red) (1 gal)', last: 3, brand: 'Fiberglass Supply Depot' },
  ] },
  { place: 'Rest of Shop', category: 'Resins & Hardeners', items: [
    { name: 'Resin Research 2100 F Fast hardener (1 gal)', last: 2, brand: 'Resin Research', notes: 'Mix 2 resin : 1 hardener' },
    { name: 'Resin Research 2000 epoxy resin', last: 3, brand: 'Resin Research', notes: 'Mix 2 resin : 1 hardener' },
    { name: 'Resin Research 2050 epoxy resin', last: 1, brand: 'Resin Research', notes: 'Mix 3 resin : 1 hardener' },
    { name: 'Resin Research 2100S slow hardener', last: 4, brand: 'Resin Research', notes: 'Mix 2 resin : 1 hardener' },
    { name: 'Polymer World polyester laminating resin (1 gal)', last: 2, brand: 'Polymer World' },
    { name: 'Resin Research 3100S slow hardener', last: 1, brand: 'Resin Research', notes: 'Mix 3 resin : 1 hardener' },
  ] },
  { place: 'Rest of Shop', category: 'Silicone Rubber (Mold Making)', items: [
    { name: 'NicPro silicone rubber for mold making - Part B (37 oz)', last: 1, brand: 'NicPro', notes: 'Mix 1A : 1B by weight. Hardness 20A' },
    { name: 'NicPro silicone rubber for mold making - Part A (37 oz)', last: 1, brand: 'NicPro', notes: 'Mix 1A : 1B by weight. Hardness 20A' },
  ] },
  { place: 'Rest of Shop', category: 'Supplies', items: [
    { name: 'Tacky tape (rolls)', last: 4, unit: 'roll' },
    { name: 'White rag box', last: 7, unit: 'box' },
  ] },
];

/** One flat list: { name, place, category, chemical, unit, brand, notes, last }. */
export const PRESETS = LIST.flatMap((g) => g.items.map((i) => ({ unit: 'ea', brand: '', notes: '', ...i, place: g.place, category: g.category, chemical: g.category !== 'Supplies' })));

const plain = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** The ready-made items that aren't in inventory yet. */
export function presetsLeft(items) {
  const have = new Set(items.map((i) => plain(i.name)));
  return PRESETS.filter((p) => !have.has(plain(p.name)));
}
export const presetNamed = (name) => PRESETS.find((p) => plain(p.name) === plain(name)) || null;
