window.PROSHOP_LABEL_CONFIG = {
  // matches Tools, COTS, Work Orders, Fixtures
  pageMatch: /\/procnc\/(tools|ots|workorders|fixtures)\//i,

  selectors: {
    toolNumber: '', description: '', edp: '', image: '',
    workImage: '' // e.g. '.whatever-panel img'
  },

  // DK-11201 (3.5" × 1.1")
  label: { widthIn: 3.5, heightIn: 1.1 },

  bridge: { host: 'com.apw.printbridge', printer: 'Brother QL-1110NWB', template_key: 'tool_storage_29x90', send: false },

  // position only → labels.js sets the label text dynamically
  // (kept at right:100px to align with the Traveler + Inspection Report buttons stacked above)
  button: { position: { right: '100px', bottom: '18px' } }
};
