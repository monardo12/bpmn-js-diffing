(function() {
  'use strict';

  var $ = require('jquery'),
      _ = require('lodash'),
      BpmnViewer = require('bpmn-js'),
      Diffing = require('bpmn-js-diffing');

  var tabCounter = 0;
  var tabs = [];
  var activeTab = null;

  var activeFilters = {
    added: true,
    removed: true,
    changed: true,
    'layout-changed': true
  };

  // --- Initial Setup ---

  function init() {
    $('#add-tab').on('click', function() {
      createNewTab('New Comparison');
    });

    $('#diff-filters input').on('change', function() {
      var type = $(this).val();
      activeFilters[type] = $(this).is(':checked');
      if (activeTab && activeTab.diffResult) {
        renderDifferences(activeTab.diffResult);
        reapplyAllHighlights(activeTab);
      }
    });

    $('#close-metadata').on('click', closeMetadata);

    $('#toggle-sidebar, #expand-sidebar').on('click', function() {
      $('#sidebar').toggleClass('collapsed');
      
      // Trigger resize after animation
      setTimeout(function() {
        if (activeTab) {
          try {
            activeTab.viewers.left.get('canvas').resized();
            activeTab.viewers.right.get('canvas').resized();
          } catch (e) { /* ignore if no diagram loaded */ }
        }
      }, 350);
    });

    // Initial Tab
    createNewTab('nxcb-order-payment');

    // Global drag-and-drop support is now handled per tab content
  }

  // --- Tab Management ---

  function createNewTab(name) {
    var id = 'tab-' + (tabCounter++);
    
    // Create DOM content from template
    var $content = $($('#tab-content-template').html());
    $content.attr('id', 'content-' + id);
    $('#viewer-container').append($content);

    var tab = {
      id: id,
      name: name,
      $content: $content,
      viewers: { left: null, right: null },
      diffResult: null,
      hiddenChanges: new Set(),
      diagrams: { left: null, right: null },
      loaded: { left: false, right: false }
    };

    // Initialize Viewers for this tab
    tab.viewers.left = createViewer(tab, 'left');
    tab.viewers.right = createViewer(tab, 'right');
    syncViewers(tab.viewers.left, tab.viewers.right);

    // Setup events for this tab's content
    setupTabSpecificEvents(tab);

    // Initial drop zone state
    updateDropZones(tab);

    tabs.push(tab);
    renderTabs();
    switchToTab(id);

    // If it's the initial tab, load diagrams
    if (name === 'nxcb-order-payment') {
      loadInitialDiagrams(tab);
    }
  }

  function renderTabs() {
    var $tabBar = $('#tab-bar');
    $tabBar.find('.tab').remove();

    tabs.forEach(function(tab) {
      var $tab = $('<div class="tab">')
        .attr('data-id', tab.id)
        .toggleClass('active', activeTab && activeTab.id === tab.id)
        .html('<span class="tab-name">' + tab.name + '</span><span class="tab-close">✕</span>');

      $tab.on('click', function(e) {
        if ($(e.target).hasClass('tab-close')) {
          closeTab(tab.id);
        } else {
          switchToTab(tab.id);
        }
      });

      $('#add-tab').before($tab);
    });
  }

  function switchToTab(id) {
    activeTab = _.find(tabs, { id: id });

    // Handle Content Visibility
    $('.tab-content').removeClass('active');
    if (activeTab) {
      activeTab.$content.addClass('active');
      
      // Important: trigger a resize when re-showing a hidden container
      try {
        activeTab.viewers.left.get('canvas').resized();
        activeTab.viewers.right.get('canvas').resized();
      } catch (e) {
        // ignore if not yet loaded
      }
    }

    renderTabs();
    updateSidebarForActiveTab();
  }

  function closeTab(id) {
    var index = _.findIndex(tabs, { id: id });
    if (index === -1) return;

    var removedTab = tabs.splice(index, 1)[0];
    
    // Cleanup DOM and Viewers
    removedTab.$content.remove();
    if (removedTab.viewers.left && typeof removedTab.viewers.left.destroy === 'function') removedTab.viewers.left.destroy();
    if (removedTab.viewers.right && typeof removedTab.viewers.right.destroy === 'function') removedTab.viewers.right.destroy();

    if (activeTab && activeTab.id === id) {
      if (tabs.length > 0) {
        switchToTab(tabs[Math.max(0, index - 1)].id);
      } else {
        activeTab = null;
        createNewTab('New Comparison');
      }
    } else {
      renderTabs();
    }
  }

  function updateSidebarForActiveTab() {
    $('#changes-list').empty();

    if (!activeTab) return;

    if (activeTab.diffResult) {
      renderDifferences(activeTab.diffResult);
    } else {
      $('#changes-list').html('<div class="empty-state" style="font-size: 1.1rem; color: var(--text-muted); padding: 40px; text-align: center;">Load diagrams to see differences</div>');
    }
  }

  // --- Viewer Logic ---

  function createViewer(tab, side) {
    var $canvas = tab.$content.find('.canvas-' + side);
    return new BpmnViewer({
      container: $canvas[0],
      height: '100%',
      width: '100%'
    });
  }

  function syncViewers(a, b) {
    var changing;
    function update(dest) {
      return function(e) {
        if (changing) return;
        changing = true;
        dest.get('canvas').viewbox(e.viewbox);
        changing = false;
      };
    }
    a.on('canvas.viewbox.changed', update(b));
    b.on('canvas.viewbox.changed', update(a));
  }

  function loadInitialDiagrams(tab) {
    var urls = {
      left: '../resources/examples/nxcb-order-payment/old.bpmn',
      right: '../resources/examples/nxcb-order-payment/new.bpmn'
    };

    console.log('Loading initial diagrams for', tab.name);

    ['left', 'right'].forEach(function(side) {
      $.get(urls[side])
        .done(function(xml) {
          importDiagram(tab, side, xml);
        })
        .fail(function(err) {
          console.error('Failed to load initial diagram:', side, urls[side], err);
          tab.$content.find('.drop-zone-' + side).append(
            $('<div class="error-msg" style="color: var(--diff-removed); margin-top: 10px;">')
              .text('Failed to load default diagram. Please drop a file manually.')
          );
        });
    });
  }

  function importDiagram(tab, side, xml) {
    tab.diagrams[side] = xml;
    tab.viewers[side].importXML(xml, function(err) {
      if (err) return console.error('Import error', err);
      tab.loaded[side] = true;
      
      updateDropZones(tab);

      if (tab.loaded.left && tab.loaded.right) {
        performDiff(tab);
      }
    });
  }

  function updateDropZones(tab) {
    tab.$content.find('.drop-zone-left').toggleClass('active', !tab.loaded.left);
    tab.$content.find('.drop-zone-right').toggleClass('active', !tab.loaded.right);
  }

  function performDiff(tab) {
    tab.diffResult = Diffing.diff(tab.viewers.left.definitions, tab.viewers.right.definitions);
    if (tab === activeTab) {
      renderDifferences(tab.diffResult);
    }
    reapplyAllHighlights(tab);
  }

  // --- Diff Rendering & Interaction ---

  function renderDifferences(result) {
    var $list = $('#changes-list');
    $list.empty();

    var categories = [
      { key: '_removed', type: 'removed', label: 'Removed' },
      { key: '_added', type: 'added', label: 'Added' },
      { key: '_layoutChanged', type: 'layout-changed', label: 'Layout' },
      { key: '_changed', type: 'changed', label: 'Changed' }
    ];

    categories.forEach(function(cat) {
      if (!activeFilters[cat.type]) return;

      $.each(result[cat.key], function(id, obj) {
        var element = (cat.type === 'changed') ? obj.model : obj;
        var name = element.name || element.id || id;

        var $item = $('<div class="change-item">')
          .attr('data-id', id)
          .attr('data-type', cat.type)
          .append(
            $('<div class="change-header">').append(
              $('<div class="change-type">').addClass(cat.type),
              $('<div class="change-name">').text(name)
            ),
            $('<div class="change-meta">').text(element.$type.replace('bpmn:', '') + ' (' + id + ')'),
            $('<div class="change-actions">').append(
              $('<button class="action-btn toggle-visibility" title="Toggle visibility">').text('👁'),
              (cat.type === 'changed' ? $('<button class="action-btn view-metadata">').text('Compare') : '')
            )
          );

        if (activeTab.hiddenChanges.has(id)) {
          $item.find('.toggle-visibility').addClass('hidden').attr('title', 'Show Highlight').text('Ø');
        }

        $item.on('click', function(e) {
          if (!$(e.target).closest('.action-btn').length) {
            focusElement(id, cat.type);
          }
        });

        $item.find('.toggle-visibility').on('click', function(e) {
          e.stopPropagation();
          toggleVisibility(id, $(this));
        });

        $item.find('.view-metadata').on('click', function(e) {
          e.stopPropagation();
          showMetadata(id, obj.attrs);
        });

        $list.append($item);
      });
    });

    if ($list.children().length === 0) {
      $list.html('<div class="empty-state" style="padding: 20px; color: var(--text-muted); font-size: 1rem;">No differences detected</div>');
    }
  }

  function reapplyAllHighlights(tab) {
    if (!tab || !tab.diffResult) return;
    
    var result = tab.diffResult;
    var mapping = { _removed: 'removed', _added: 'added', _layoutChanged: 'layout-changed', _changed: 'changed' };

    _.forEach(mapping, function(type, catKey) {
      _.forEach(result[catKey], function(obj, id) {
        if (!tab.hiddenChanges.has(id) && activeFilters[type]) {
          applyHighlight(tab, id, type);
        } else {
          removeHighlight(tab, id, type);
        }
      });
    });
  }

  function applyHighlight(tab, id, type) {
    var viewers = tab.viewers;
    var cls = 'diff-' + type;

    var symbol = '';
    if (type === 'removed') symbol = '&minus;';
    else if (type === 'added') symbol = '&#43;';
    else if (type === 'changed') symbol = '&#9998;';
    else if (type === 'layout-changed') symbol = '&#8680;';

    // In old CSS, marker classes were .marker-removed, .marker-added, .marker-changed, .marker-layout-changed
    var markerCls = 'marker-' + type;

    function addOverlay(viewer) {
      try {
        viewer.get('canvas').addMarker(id, cls);
        viewer.get('overlays').add(id, 'diff-icon', {
          position: { top: -12, right: 12 },
          show: { minZoom: 0, maxZoom: 100 },
          html: '<span class="marker ' + markerCls + '">' + symbol + '</span>'
        });
      } catch(e) {}
    }

    if (type === 'removed') {
      addOverlay(viewers.left);
    } else if (type === 'added') {
      addOverlay(viewers.right);
    } else {
      addOverlay(viewers.left);
      addOverlay(viewers.right);
    }
  }

  function removeHighlight(tab, id, type) {
    var viewers = tab.viewers;
    var cls = 'diff-' + type;

    function removeOverlay(viewer) {
      try {
        viewer.get('canvas').removeMarker(id, cls);
        viewer.get('overlays').remove({ element: id, type: 'diff-icon' });
      } catch(e) {}
    }

    if (type === 'removed') {
      removeOverlay(viewers.left);
    } else if (type === 'added') {
      removeOverlay(viewers.right);
    } else {
      removeOverlay(viewers.left);
      removeOverlay(viewers.right);
    }
  }

  function focusElement(id, type) {
    $('.change-item').removeClass('active');
    $('.change-item[data-id="' + id + '"]').addClass('active');

    var viewer = (type === 'added') ? activeTab.viewers.right : activeTab.viewers.left;
    var elementRegistry = viewer.get('elementRegistry');
    var element = elementRegistry.getById(id);
    
    if (!element) return;

    var $container = $(viewer._container || viewer.get('canvas')._container || '.canvas-wrapper');
    var containerWidth = $container.width() || 800;
    var containerHeight = $container.height() || 600;

    var x, y;

    if (element.waypoints && element.waypoints.length > 0) {
      x = element.waypoints[0].x;
      y = element.waypoints[0].y;
    } else {
      x = element.x + (element.width || 0) / 2;
      y = element.y + (element.height || 0) / 2;
    }

    try {
      viewer.get('canvas').viewbox({
        x: x - (containerWidth / 2),
        y: y - ((containerHeight / 2) - 100),
        width: containerWidth,
        height: containerHeight
      });
    } catch (e) {
      console.warn('Focus failed for', id, e);
    }
  }

  function toggleVisibility(id, $btn) {
    var $item = $btn.closest('.change-item');
    var type = $item.attr('data-type');

    if (activeTab.hiddenChanges.has(id)) {
      activeTab.hiddenChanges.delete(id);
      $btn.removeClass('hidden').text('👁');
      applyHighlight(activeTab, id, type);
    } else {
      activeTab.hiddenChanges.add(id);
      $btn.addClass('hidden').text('Ø');
      removeHighlight(activeTab, id, type);
    }
  }

  // --- Metadata Comparison ---

  function formatValue(val) {
    if (val === undefined || val === null) {
      return '—';
    }

    if (Array.isArray(val)) {
      if (val.length === 0) return '[]';
      // It might be a diff array from jsondiffpatch or just a list of items
      var isDiffArray = val.length === 3 && val[2] === 0; // jsondiffpatch moved item indicator, or similar Array semantics
      if (val.length === 1 && val[0] === '') return '[Empty]'; 

      var items = val.map(function(item) {
        return '<li>' + formatValue(item) + '</li>';
      });
      return '<ul style="margin: 0; padding-left: 20px;">' + items.join('') + '</ul>';
    }

    if (typeof val === 'object') {
      // Handle BPMN Documentation
      if (val.$type === 'bpmn:Documentation') {
        return val.text || '(empty documentation)';
      }

      // Handle Camunda Listeners
      if (val.$type === 'camunda:ExecutionListener' || val.$type === 'camunda:TaskListener') {
        var eventStr = val.event ? ' (event: ' + val.event + ')' : '';
        var execStr = val.class || val.delegateExpression || val.expression || 'none';
        return '<b>' + val.$type.replace('camunda:', '') + '</b>' + eventStr + ': ' + execStr;
      }

      // Handle Camunda In/Out Mappings
      if (val.$type === 'camunda:In' || val.$type === 'camunda:Out') {
        var mappingStr = (val.source || val.sourceExpression || '???') + ' ➔ ' + (val.target || '???');
        if (val.businessKey) {
          mappingStr = 'Business Key: ' + val.businessKey;
        }
        return '<b>' + val.$type.replace('camunda:', '') + '</b>: ' + mappingStr;
      }

      // Handle Camunda Field extensions
      if (val.$type === 'camunda:Field') {
          return '<b>Field (' + val.name + ')</b>: ' + (val.stringValue || val.expression || 'none');
      }

      // Handle ExtensionElements wrapping
      if (val.$type === 'bpmn:ExtensionElements') {
        if (val.values && val.values.length > 0) {
           return formatValue(val.values);
        }
        return '(empty extensions)';
      }

      // If it's a generic object with a type, show its type and properties
      if (val.$type) {
         var props = [];
         for (var key in val) {
            if (key !== '$type' && key !== '$parent' && typeof val[key] !== 'object' && typeof val[key] !== 'function') {
                props.push(key + ': ' + val[key]);
            }
         }
         return '<i>' + val.$type + '</i><br/>' + props.join('<br/>');
      }

      // Fallback for JS diff objects or deeply nested simple objects
      try {
        return '<pre style="margin:0; white-space: pre-wrap; font-size: 0.85em;">' + JSON.stringify(val, null, 2) + '</pre>';
      } catch (e) {
        return '[object Object]';
      }
    }

    // Primitives
    return String(val);
  }

  function showMetadata(id, attrs) {
    var $overlay = $('#metadata-overlay');
    var $content = $('#metadata-content');
    $content.empty();

    var $table = $('<table class="metadata-table">').append(
      $('<thead>').append(
        $('<tr>').append($('<th>Attr</th>'), $('<th>Old Value</th>'), $('<th>New Value</th>'))
      )
    );

    var $tbody = $('<tbody>');
    $.each(attrs, function(name, change) {
      $tbody.append(
        $('<tr>').append(
          $('<td>').css('font-weight', 'bold').text(name),
          $('<td class="val-old">').html(formatValue(change.oldValue)),
          $('<td class="val-new">').html(formatValue(change.newValue))
        )
      );
    });

    $table.append($tbody);
    $content.append($table);
    $overlay.css('display', 'flex');
  }

  function closeMetadata() {
    $('#metadata-overlay').hide();
  }

  // --- Tab Specific Events ---

  function setupTabSpecificEvents(tab) {
    ['left', 'right'].forEach(function(side) {
      var $content = tab.$content;
      var $zone = $content.find('.drop-zone-' + side);
      var $input = $content.find('.file-' + side);
      var $btn = $content.find('.btn-' + side);

      var $container = $zone.parent();

      $container.on('dragover', function(e) {
        e.preventDefault();
        if (!tab.loaded[side]) {
          $zone.addClass('active');
        }
      });

      $zone.on('dragleave', function() {
        if (tab.loaded[side]) $zone.removeClass('active');
      });

      $zone.on('drop', function(e) {
        e.preventDefault();
        $zone.removeClass('active');
        var files = e.originalEvent.dataTransfer.files;
        if (files.length) handleFile(tab, files[0], side);
      });

      $btn.on('click', function(e) {
        e.preventDefault();
        e.stopPropagation();
        $input.click();
      });

      $input.on('change', function(e) {
        if (this.files.length) handleFile(tab, this.files[0], side);
      });
    });
  }

  function handleFile(tab, file, side) {
    var reader = new FileReader();
    reader.onload = function(e) {
      importDiagram(tab, side, e.target.result);
      if (tab.name === 'New Comparison' || tab.name === 'Pizza Collaboration') {
        tab.name = file.name;
        renderTabs();
      }
    };
    reader.readAsText(file);
  }

  $(init);

})();
