/** What the shapes on a drawing mean: for "How this works", in GatorWire and in the read-only page. [how it looks, words] */
const box = (fill) => `border:1.5px solid #3b4652;border-radius:5px;background:${fill}`;
export const SHAPES = [
  [box('#fff'), 'A part, such as the battery'],
  [box('#eef2f7'), 'A connector, where it unplugs'],
  [box('#fff6de'), 'A splice, where wires join for good'],
  ['height:3px;background:linear-gradient(#8494a5,#5d6d7e)', 'One line can be several wires'],
];
