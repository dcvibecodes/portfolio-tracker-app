// Single source of truth for Invest More's keyboard shortcuts.
// Loaded by the browser for both key handling and the shortcuts sheet.
// Keep platform wording in `mac`/`other`.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.InvestMoreShortcuts = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var groups = [
    {
      title: 'Navigation',
      items: [
        {
          id: 'search',
          mac: '⌘ K',
          other: 'Ctrl K',
          action: 'Search holdings or closed lots',
          match: { key: 'k', mod: true, allowInField: true },
        },
        {
          id: 'shortcuts',
          mac: '?',
          other: '?',
          action: 'Open keyboard shortcuts',
          match: { key: '?', mod: false },
        },
        {
          id: 'escape',
          mac: 'Esc',
          other: 'Esc',
          action: 'Close modal, sheet or dialog',
          match: { key: 'Escape', mod: false, allowInField: true },
        },
      ],
    },
    {
      title: 'Portfolio',
      items: [
        {
          id: 'new-transaction',
          mac: 'N',
          other: 'N',
          action: 'New transaction',
          match: { key: 'n', mod: false },
        },
      ],
    },
    {
      title: 'Editor',
      items: [
        {
          id: 'save',
          mac: '⌘ Enter',
          other: 'Ctrl Enter',
          action: 'Save the open modal or form',
          match: { context: 'modal' },
        },
      ],
    },
  ];

  return { groups: groups };
});
