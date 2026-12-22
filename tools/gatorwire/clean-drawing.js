/**
 * one.solar: cleans a drawing before it goes on the page. A drawing comes from whoever made the project file, and
 * could hide code that would run with your sign-in. tools/gatorwire-onesolar.mjs puts this into a GatorWire build.
 * DOMPurify is gatorwire/purify.min.js. foreignObject is how Draw.io writes its labels. The result is also read as
 * XML (PNG export), which doesn't know &nbsp;.
 */
function gwCleanDrawing(e){return DOMPurify.sanitize(e,{ADD_TAGS:[`foreignObject`],ADD_ATTR:[`pointer-events`,`requiredFeatures`,`target`],HTML_INTEGRATION_POINTS:{foreignobject:!0}}).replaceAll(`&nbsp;`,`&#160;`)}
