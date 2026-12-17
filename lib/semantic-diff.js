'use strict';

var _ = require('lodash');


var SCALAR_PROPERTIES = [
  'name',
  'calledElement',
  'scriptFormat',
  'implementation',
  'operationRef',
  'messageRef',
  'signalRef',
  'errorRef',
  'escalationRef',
  'initiator',
  'formKey',
  'assignee',
  'candidateUsers',
  'candidateGroups',
  'dueDate',
  'followUpDate',
  'priority',
  'decisionRef',
  'resultVariable',
  'topic',
  'class',
  'delegateExpression',
  'expression',
  'type'
];

var EXTENSION_COMPARE_FIELDS = [
  'source',
  'sourceExpression',
  'target',
  'businessKey',
  'variables',
  'local',
  'name',
  'stringValue',
  'string',
  'expression',
  'event',
  'class',
  'delegateExpression',
  'scriptFormat'
];


function isTracked(element) {
  if (!element || !element.$instanceOf) {
    return false;
  }

  return element.$instanceOf('bpmn:FlowElement') ||
         element.$instanceOf('bpmn:MessageFlow') ||
         element.$instanceOf('bpmn:Participant') ||
         element.$instanceOf('bpmn:Lane') ||
         element.$instanceOf('bpmn:Process');
}

function isDiShape(element) {
  return element && element.$instanceOf && (
    element.$instanceOf('bpmndi:BPMNShape') ||
    element.$instanceOf('bpmndi:BPMNEdge')
  );
}

function getBpmnElementId(di) {
  var bpmnElement = di && di.bpmnElement;
  return bpmnElement && bpmnElement.id;
}


function collectElements(definitions, map) {
  map = map || {};

  function visit(element) {
    if (!element || typeof element !== 'object') {
      return;
    }

    if (element.id && isTracked(element) && !map[element.id]) {
      map[element.id] = element;
    }

    if (element.$instanceOf && element.$instanceOf('bpmn:LaneSet')) {
      _.forEach(element.lanes, visit);
      return;
    }

    if (element.flowElements) {
      _.forEach(element.flowElements, visit);
    }

    if (element.laneSets) {
      _.forEach(element.laneSets, visit);
    }

    if (element.artifacts) {
      _.forEach(element.artifacts, visit);
    }

    if (element.messageFlows) {
      _.forEach(element.messageFlows, visit);
    }

    if (element.participants) {
      _.forEach(element.participants, function(participant) {
        visit(participant);
        if (participant.processRef) {
          visit(participant.processRef);
        }
      });
    }

    // Nested subprocess / ad-hoc / transaction
    if (element.flowElements && element.$instanceOf && element.$instanceOf('bpmn:SubProcess')) {
      _.forEach(element.flowElements, visit);
    }
  }

  _.forEach(definitions.rootElements, visit);

  return map;
}


function collectDi(definitions, map) {
  map = map || {};

  _.forEach(definitions.diagrams, function(diagram) {
    var plane = diagram.plane;
    if (!plane) {
      return;
    }

    function visitDi(di) {
      if (!di) {
        return;
      }

      if (isDiShape(di)) {
        var id = getBpmnElementId(di);
        if (id) {
          map[id] = di;
        }
      }

      _.forEach(di.planeElement || di.children, visitDi);
    }

    visitDi(plane);
  });

  return map;
}


function textValue(value) {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value === 'string') {
    return value;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  if (value.body !== undefined && value.body !== null) {
    return String(value.body);
  }

  if (value.text !== undefined && value.text !== null) {
    return String(value.text);
  }

  if (value.script !== undefined && value.script !== null) {
    return textValue(value.script);
  }

  return undefined;
}


function valuesEqual(a, b) {
  if (a === b) {
    return true;
  }

  if (a === undefined || a === null || a === '') {
    return b === undefined || b === null || b === '';
  }

  if (b === undefined || b === null || b === '') {
    return false;
  }

  return String(a) === String(b);
}


function pushDetail(details, group, path, oldValue, newValue) {
  if (valuesEqual(oldValue, newValue)) {
    return;
  }

  details.push({
    group: group,
    path: path,
    oldValue: oldValue === undefined || oldValue === null ? undefined : oldValue,
    newValue: newValue === undefined || newValue === null ? undefined : newValue
  });
}


function getDocumentationText(element) {
  if (!element || !element.documentation || !element.documentation.length) {
    return undefined;
  }

  return element.documentation.map(function(doc) {
    return textValue(doc) || '';
  }).join('\n');
}


function getScriptText(element) {
  if (!element) {
    return undefined;
  }

  // ScriptTask stores script as a string property in bpmn-moddle
  if (typeof element.script === 'string') {
    return element.script;
  }

  return textValue(element.script);
}


function getConditionText(element) {
  if (!element || !element.conditionExpression) {
    return undefined;
  }

  return textValue(element.conditionExpression);
}


function getAttrs(element) {
  return (element && element.$attrs) || {};
}


function extensionKey(ext) {
  if (!ext || !ext.$type) {
    return null;
  }

  var type = ext.$type;

  if (type === 'camunda:In' || type === 'camunda:Out' ||
      type === 'camunda:in' || type === 'camunda:out') {
    if (ext.businessKey !== undefined && ext.businessKey !== null) {
      return type + '|businessKey';
    }
    return type + '|target:' + (ext.target || '');
  }

  if (type === 'camunda:ExecutionListener' || type === 'camunda:TaskListener' ||
      type === 'camunda:executionListener' || type === 'camunda:taskListener') {
    return type + '|event:' + (ext.event || '') +
           '|impl:' + (ext.class || ext.delegateExpression || ext.expression ||
                       (ext.script && (ext.script.resource || textValue(ext.script))) || '');
  }

  if (type === 'camunda:Field' || type === 'camunda:field' ||
      type === 'camunda:InputParameter' || type === 'camunda:OutputParameter' ||
      type === 'camunda:inputParameter' || type === 'camunda:outputParameter' ||
      type === 'camunda:Property' || type === 'camunda:property') {
    return type + '|name:' + (ext.name || '');
  }

  if (type === 'camunda:InputOutput' || type === 'camunda:inputOutput') {
    return type;
  }

  // Generic: type + identifying scalars
  var parts = [ type ];
  _.forEach(['name', 'event', 'target', 'source', 'id'], function(field) {
    if (ext[field] !== undefined && ext[field] !== null && ext[field] !== '') {
      parts.push(field + ':' + ext[field]);
    }
  });

  return parts.join('|');
}


function getExtensionValues(element) {
  if (!element || !element.extensionElements || !element.extensionElements.values) {
    return [];
  }

  return element.extensionElements.values;
}


function indexExtensions(values) {
  var map = {};
  var counters = {};

  _.forEach(values, function(ext) {
    var key = extensionKey(ext);
    if (!key) {
      return;
    }

    if (map[key]) {
      counters[key] = (counters[key] || 1) + 1;
      key = key + '#' + counters[key];
    }

    map[key] = ext;
  });

  return map;
}


function describeExtension(ext) {
  if (!ext) {
    return undefined;
  }

  var type = (ext.$type || '').replace(/^camunda:/i, '');
  var bits = [ type ];

  if (ext.name) {
    bits.push('name=' + ext.name);
  }
  if (ext.event) {
    bits.push('event=' + ext.event);
  }
  if (ext.target) {
    bits.push('target=' + ext.target);
  }
  if (ext.businessKey) {
    bits.push('businessKey=' + ext.businessKey);
  }
  if (ext.source) {
    bits.push('source=' + ext.source);
  }
  if (ext.sourceExpression) {
    bits.push('sourceExpression=' + ext.sourceExpression);
  }
  if (ext.class) {
    bits.push('class=' + ext.class);
  }
  if (ext.expression) {
    bits.push('expression=' + ext.expression);
  }
  if (ext.delegateExpression) {
    bits.push('delegateExpression=' + ext.delegateExpression);
  }
  if (ext.stringValue || ext.string) {
    bits.push('value=' + (ext.stringValue || ext.string));
  }

  var scriptText = textValue(ext.script);
  if (scriptText) {
    bits.push('script=' + scriptText);
  }

  // Nested input/output parameters
  if (ext.inputParameters || ext.outputParameters) {
    var params = [].concat(ext.inputParameters || [], ext.outputParameters || []);
    bits.push('params=' + params.map(function(p) {
      return (p.name || '?') + '=' + (textValue(p) || p.stringValue || p.expression || '');
    }).join(','));
  }

  return bits.join(', ');
}


function extensionGroup(ext) {
  if (!ext || !ext.$type) {
    return 'mapping';
  }

  var type = ext.$type.toLowerCase();

  if (type.indexOf('listener') !== -1) {
    return 'listener';
  }

  if (type.indexOf('input') !== -1 || type.indexOf('output') !== -1 ||
      type.indexOf(':in') !== -1 || type.indexOf(':out') !== -1 ||
      type.indexOf('field') !== -1 || type.indexOf('property') !== -1) {
    return 'mapping';
  }

  return 'mapping';
}


function compareExtensions(oldElement, newElement, details) {
  var oldMap = indexExtensions(getExtensionValues(oldElement));
  var newMap = indexExtensions(getExtensionValues(newElement));
  var keys = _.uniq(Object.keys(oldMap).concat(Object.keys(newMap)));

  _.forEach(keys, function(key) {
    var oldExt = oldMap[key];
    var newExt = newMap[key];
    var group = extensionGroup(oldExt || newExt);
    var label = key.split('|')[0].replace(/^camunda:/i, '') +
                (key.indexOf('target:') !== -1 ? ' → ' + key.split('target:')[1].split('#')[0] :
                 key.indexOf('name:') !== -1 ? ' (' + key.split('name:')[1].split('#')[0] + ')' :
                 key.indexOf('event:') !== -1 ? ' @' + key.split('event:')[1].split('|')[0] :
                 key.indexOf('businessKey') !== -1 ? ' businessKey' : '');

    if (!oldExt) {
      pushDetail(details, group, label, undefined, describeExtension(newExt));
      return;
    }

    if (!newExt) {
      pushDetail(details, group, label, describeExtension(oldExt), undefined);
      return;
    }

    // Compare individual fields for a more precise path
    var fieldChanged = false;

    _.forEach(EXTENSION_COMPARE_FIELDS, function(field) {
      var oldVal = oldExt[field];
      var newVal = newExt[field];

      if (!valuesEqual(oldVal, newVal)) {
        fieldChanged = true;
        pushDetail(details, group, label + '.' + field, oldVal, newVal);
      }
    });

    var oldScript = textValue(oldExt.script);
    var newScript = textValue(newExt.script);
    if (!valuesEqual(oldScript, newScript)) {
      fieldChanged = true;
      pushDetail(details, group === 'listener' ? 'listener' : 'script', label + '.script', oldScript, newScript);
    }

    // Nested input/output on camunda:InputOutput
    if (oldExt.inputParameters || newExt.inputParameters ||
        oldExt.outputParameters || newExt.outputParameters) {
      var oldDesc = describeExtension(oldExt);
      var newDesc = describeExtension(newExt);
      if (!valuesEqual(oldDesc, newDesc) && !fieldChanged) {
        pushDetail(details, group, label, oldDesc, newDesc);
      }
    }
  });
}


function compareElements(oldElement, newElement) {
  var details = [];
  var attrs = {};

  function record(group, path, oldValue, newValue, asAttr) {
    if (valuesEqual(oldValue, newValue)) {
      return;
    }

    pushDetail(details, group, path, oldValue, newValue);

    if (asAttr) {
      attrs[path] = {
        oldValue: oldValue === undefined || oldValue === null ? undefined : oldValue,
        newValue: newValue === undefined || newValue === null ? undefined : newValue
      };
    }
  }

  // Scalar properties
  _.forEach(SCALAR_PROPERTIES, function(prop) {
    var oldVal = oldElement[prop];
    var newVal = newElement[prop];

    // Skip script here; handled below as script group
    if (prop === 'script') {
      return;
    }

    if (typeof oldVal === 'object' && oldVal !== null) {
      oldVal = textValue(oldVal);
    }
    if (typeof newVal === 'object' && newVal !== null) {
      newVal = textValue(newVal);
    }

    record('property', prop, oldVal, newVal, true);
  });

  // Script body
  record('script', 'script', getScriptText(oldElement), getScriptText(newElement), true);

  // Condition expression
  record('condition', 'conditionExpression', getConditionText(oldElement), getConditionText(newElement), true);

  // Documentation
  record('documentation', 'documentation', getDocumentationText(oldElement), getDocumentationText(newElement), true);

  // $attrs (Camunda and other vendor attributes)
  var oldAttrs = getAttrs(oldElement);
  var newAttrs = getAttrs(newElement);
  var attrKeys = _.uniq(Object.keys(oldAttrs).concat(Object.keys(newAttrs)));

  _.forEach(attrKeys, function(key) {
    record('attribute', key, oldAttrs[key], newAttrs[key], true);
  });

  // Extension elements
  compareExtensions(oldElement, newElement, details);

  return {
    details: details,
    attrs: attrs
  };
}


function snapshotElement(element) {
  var details = [];
  var attrs = {};

  function record(group, path, oldValue, newValue, asAttr) {
    if (newValue === undefined || newValue === null || newValue === '') {
      return;
    }

    details.push({
      group: group,
      path: path,
      oldValue: undefined,
      newValue: newValue
    });

    if (asAttr) {
      attrs[path] = { oldValue: undefined, newValue: newValue };
    }
  }

  _.forEach(SCALAR_PROPERTIES, function(prop) {
    if (prop === 'script') {
      return;
    }
    var val = element[prop];
    if (typeof val === 'object' && val !== null) {
      val = textValue(val);
    }
    record('property', prop, undefined, val, true);
  });

  record('script', 'script', undefined, getScriptText(element), true);
  record('condition', 'conditionExpression', undefined, getConditionText(element), true);
  record('documentation', 'documentation', undefined, getDocumentationText(element), true);

  var elementAttrs = getAttrs(element);
  _.forEach(Object.keys(elementAttrs), function(key) {
    record('attribute', key, undefined, elementAttrs[key], true);
  });

  _.forEach(getExtensionValues(element), function(ext) {
    var key = extensionKey(ext) || (ext.$type || 'extension');
    var label = key.split('|')[0].replace(/^camunda:/i, '');

    if (key.indexOf('target:') !== -1) {
      label += ' → ' + key.split('target:')[1].split('#')[0];
    } else if (key.indexOf('name:') !== -1) {
      label += ' (' + key.split('name:')[1].split('#')[0] + ')';
    } else if (key.indexOf('event:') !== -1) {
      label += ' @' + key.split('event:')[1].split('|')[0];
    } else if (key.indexOf('businessKey') !== -1) {
      label += ' businessKey';
    }

    details.push({
      group: extensionGroup(ext),
      path: label,
      oldValue: undefined,
      newValue: describeExtension(ext)
    });
  });

  return {
    details: details,
    attrs: attrs
  };
}


function invertSnapshot(snapshot) {
  return {
    details: snapshot.details.map(function(d) {
      return {
        group: d.group,
        path: d.path,
        oldValue: d.newValue,
        newValue: undefined
      };
    }),
    attrs: _.mapValues(snapshot.attrs, function(v) {
      return { oldValue: v.newValue, newValue: undefined };
    })
  };
}


function boundsChanged(a, b) {
  if (!a && !b) {
    return false;
  }
  if (!a || !b) {
    return true;
  }

  return !valuesEqual(a.x, b.x) ||
         !valuesEqual(a.y, b.y) ||
         !valuesEqual(a.width, b.width) ||
         !valuesEqual(a.height, b.height);
}


function waypointsChanged(a, b) {
  var wa = (a && a.waypoint) || [];
  var wb = (b && b.waypoint) || [];

  if (wa.length !== wb.length) {
    return true;
  }

  for (var i = 0; i < wa.length; i++) {
    if (!valuesEqual(wa[i].x, wb[i].x) || !valuesEqual(wa[i].y, wb[i].y)) {
      return true;
    }
  }

  return false;
}


function layoutChanged(oldDi, newDi) {
  if (!oldDi || !newDi) {
    return !!(oldDi || newDi);
  }

  if (oldDi.$instanceOf('bpmndi:BPMNShape') || newDi.$instanceOf('bpmndi:BPMNShape')) {
    return boundsChanged(oldDi.bounds, newDi.bounds);
  }

  if (oldDi.$instanceOf('bpmndi:BPMNEdge') || newDi.$instanceOf('bpmndi:BPMNEdge')) {
    return waypointsChanged(oldDi, newDi);
  }

  return false;
}


/**
 * Compare two BPMN definitions by element id.
 *
 * @param {ModdleElement} aDefinitions
 * @param {ModdleElement} bDefinitions
 * @returns {{
 *   _added: Object,
 *   _removed: Object,
 *   _changed: Object,
 *   _layoutChanged: Object
 * }}
 */
function semanticDiff(aDefinitions, bDefinitions) {
  var oldElements = collectElements(aDefinitions);
  var newElements = collectElements(bDefinitions);
  var oldDi = collectDi(aDefinitions);
  var newDi = collectDi(bDefinitions);

  var added = {};
  var removed = {};
  var changed = {};
  var layoutChangedMap = {};

  var oldIds = Object.keys(oldElements);
  var newIds = Object.keys(newElements);

  _.forEach(newIds, function(id) {
    if (!oldElements[id]) {
      var snap = snapshotElement(newElements[id]);
      added[id] = newElements[id];
      added[id]._diffDetails = snap.details;
      // Store details on a wrapper-friendly structure via changed-like side channel
      // Actual API: keep element as value, attach details for consumers that look for them
    }
  });

  // Re-build added with a consistent shape that includes details
  added = {};
  _.forEach(newIds, function(id) {
    if (!oldElements[id]) {
      var addedSnap = snapshotElement(newElements[id]);
      var addedElement = newElements[id];
      // Preserve element identity for highlights; expose details alongside
      added[id] = addedElement;
      Object.defineProperty(addedElement, '_diffSnapshot', {
        value: addedSnap,
        enumerable: false,
        configurable: true
      });
    }
  });

  removed = {};
  _.forEach(oldIds, function(id) {
    if (!newElements[id]) {
      var removedSnap = invertSnapshot(snapshotElement(oldElements[id]));
      var removedElement = oldElements[id];
      removed[id] = removedElement;
      Object.defineProperty(removedElement, '_diffSnapshot', {
        value: removedSnap,
        enumerable: false,
        configurable: true
      });
    }
  });

  _.forEach(oldIds, function(id) {
    if (!newElements[id]) {
      return;
    }

    var comparison = compareElements(oldElements[id], newElements[id]);

    if (comparison.details.length > 0) {
      changed[id] = {
        model: newElements[id],
        attrs: comparison.attrs,
        details: comparison.details
      };
    }
  });

  var diIds = _.uniq(Object.keys(oldDi).concat(Object.keys(newDi)));

  _.forEach(diIds, function(id) {
    // Only report layout for elements that exist on at least one semantic side
    // Prefer the BPMN element from new, then old
    var bpmnElement = newElements[id] || oldElements[id];
    if (!bpmnElement) {
      // DI may reference an element we track via bpmnElement on the DI itself
      var diRef = (newDi[id] || oldDi[id]);
      bpmnElement = diRef && diRef.bpmnElement;
    }

    if (!bpmnElement || !isTracked(bpmnElement)) {
      return;
    }

    // Skip layout for purely added/removed — structural change is enough
    if (added[id] || removed[id]) {
      return;
    }

    if (layoutChanged(oldDi[id], newDi[id])) {
      layoutChangedMap[id] = bpmnElement;
    }
  });

  return {
    _added: added,
    _removed: removed,
    _changed: changed,
    _layoutChanged: layoutChangedMap
  };
}


module.exports = semanticDiff;
module.exports.collectElements = collectElements;
module.exports.compareElements = compareElements;
module.exports.snapshotElement = snapshotElement;
module.exports.getDetails = function(entry) {
  if (!entry) {
    return [];
  }
  if (entry.details) {
    return entry.details;
  }
  if (entry._diffSnapshot) {
    return entry._diffSnapshot.details;
  }
  return [];
};
