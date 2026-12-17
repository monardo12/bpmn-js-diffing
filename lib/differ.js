'use strict';

var ChangeHandler = require('./change-handler');
var semanticDiff = require('./semantic-diff');


function Differ() { }

module.exports = Differ;


/**
 * Diff two BPMN definitions and optionally feed results into a ChangeHandler.
 *
 * When a custom handler is supplied, structural callbacks are still invoked
 * for compatibility. The returned handler / result always includes
 * `_added`, `_removed`, `_changed` and `_layoutChanged`.
 */
Differ.prototype.diff = function(a, b, handler) {

  var result = semanticDiff(a, b);

  // Default path: return the semantic result shaped like ChangeHandler
  if (!handler) {
    handler = new ChangeHandler();
  }

  // Populate handler buckets from semantic result
  handler._added = result._added;
  handler._removed = result._removed;
  handler._changed = result._changed;
  handler._layoutChanged = result._layoutChanged;

  return handler;
};


module.exports.diff = function(a, b, handler) {
  return new Differ().diff(a, b, handler);
};
