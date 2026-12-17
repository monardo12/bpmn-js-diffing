(function() {
  'use strict';

  var $ = require('jquery'),
      _ = require('lodash'),
      BpmnViewer = require('bpmn-js'),
      // Prefer the rebuilt semantic differ when the standalone bundle is present
      Diffing = (typeof BpmnJsDiffing !== 'undefined') ? BpmnJsDiffing : require('bpmn-js-diffing');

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

  var GROUP_LABELS = {
    property: 'property',
    attribute: 'attribute',
    script: 'script',
    condition: 'condition',
    mapping: 'mapping',
    listener: 'listener',
    documentation: 'documentation'
  };

  function getEntryDetails(obj, type) {
    if (!obj) {
      return [];
    }

    if (type === 'changed' && obj.details) {
      return obj.details;
    }

    if (obj._diffSnapshot && obj._diffSnapshot.details) {
      return obj._diffSnapshot.details;
    }

    // Fallback: synthesize details from attrs map
    if (type === 'changed' && obj.attrs) {
      return Object.keys(obj.attrs).map(function(path) {
        return {
          group: 'property',
          path: path,
          oldValue: obj.attrs[path].oldValue,
          newValue: obj.attrs[path].newValue
        };
      });
    }

    return [];
  }

  function summarizeDetails(details) {
    if (!details || !details.length) {
      return '';
    }

    var counts = {};
    details.forEach(function(d) {
      var key = d.group || 'property';
      counts[key] = (counts[key] || 0) + 1;
    });

    return Object.keys(counts).map(function(key) {
      var n = counts[key];
      var label = GROUP_LABELS[key] || key;
      if (n === 1) {
        return label;
      }
      if (label === 'property') {
        return n + ' properties';
      }
      return n + ' ' + label + 's';
    }).join(', ');
  }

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
        var details = getEntryDetails(obj, cat.type);
        var summary = summarizeDetails(details);
        var typeLabel = (element.$type || '').replace('bpmn:', '');
        var metaText = typeLabel + ' (' + id + ')' + (summary ? ' — ' + summary : '');
        var canCompare = cat.type !== 'layout-changed' && details.length > 0;

        var $item = $('<div class="change-item">')
          .attr('data-id', id)
          .attr('data-type', cat.type)
          .append(
            $('<div class="change-header">').append(
              $('<div class="change-type">').addClass(cat.type),
              $('<div class="change-name">').text(name)
            ),
            $('<div class="change-meta">').text(metaText),
            $('<div class="change-actions">').append(
              $('<button class="action-btn toggle-visibility" title="Toggle visibility">').text('👁'),
              (canCompare ? $('<button class="action-btn view-metadata">').text('Compare') : '')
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
          showMetadata(id, name, details);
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

  var MULTILINE_GROUPS = {
    script: true,
    condition: true,
    documentation: true,
    listener: true
  };

  var GROUP_SECTION_TITLES = {
    property: 'Properties',
    attribute: 'Attributes',
    script: 'Script',
    condition: 'Condition',
    mapping: 'Parameters & Mappings',
    listener: 'Listeners',
    documentation: 'Documentation'
  };

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatCellValue(val) {
    if (val === undefined || val === null || val === '') {
      return '—';
    }

    return escapeHtml(String(val));
  }

  function isMultilineDetail(detail) {
    if (MULTILINE_GROUPS[detail.group]) {
      return true;
    }

    var oldStr = detail.oldValue == null ? '' : String(detail.oldValue);
    var newStr = detail.newValue == null ? '' : String(detail.newValue);

    return oldStr.indexOf('\n') !== -1 ||
           newStr.indexOf('\n') !== -1 ||
           oldStr.length > 80 ||
           newStr.length > 80;
  }

  function renderTextCompare(detail) {
    return $(
      '<div class="detail-text-compare">' +
        '<div class="detail-text-path">' + escapeHtml(detail.path) + '</div>' +
        '<div class="detail-text-cols">' +
          '<div class="detail-text-col val-old">' +
            '<div class="detail-text-label">Old</div>' +
            '<pre>' + formatCellValue(detail.oldValue) + '</pre>' +
          '</div>' +
          '<div class="detail-text-col val-new">' +
            '<div class="detail-text-label">New</div>' +
            '<pre>' + formatCellValue(detail.newValue) + '</pre>' +
          '</div>' +
        '</div>' +
      '</div>'
    );
  }

  function showMetadata(id, name, details) {
    var $overlay = $('#metadata-overlay');
    var $content = $('#metadata-content');
    $content.empty();

    $overlay.find('.metadata-header .app-title').text(name || id);

    if (!details || !details.length) {
      $content.append($('<div class="empty-state">').text('No detail differences recorded'));
      $overlay.css('display', 'flex');
      return;
    }

    var grouped = {};
    var order = ['property', 'attribute', 'script', 'condition', 'mapping', 'listener', 'documentation'];

    details.forEach(function(d) {
      var g = d.group || 'property';
      if (!grouped[g]) {
        grouped[g] = [];
      }
      grouped[g].push(d);
    });

    order.forEach(function(group) {
      var items = grouped[group];
      if (!items || !items.length) {
        return;
      }

      var $section = $('<section class="detail-section">').append(
        $('<h3 class="detail-section-title">').text(GROUP_SECTION_TITLES[group] || group)
      );

      var tableItems = [];
      var textItems = [];

      items.forEach(function(detail) {
        if (isMultilineDetail(detail)) {
          textItems.push(detail);
        } else {
          tableItems.push(detail);
        }
      });

      if (tableItems.length) {
        var $table = $('<table class="metadata-table">').append(
          $('<thead>').append(
            $('<tr>').append(
              $('<th>').text('Path'),
              $('<th>').text('Old'),
              $('<th>').text('New')
            )
          )
        );
        var $tbody = $('<tbody>');
        tableItems.forEach(function(detail) {
          $tbody.append(
            $('<tr>').append(
              $('<td>').addClass('detail-path').text(detail.path),
              $('<td class="val-old">').html(formatCellValue(detail.oldValue)),
              $('<td class="val-new">').html(formatCellValue(detail.newValue))
            )
          );
        });
        $table.append($tbody);
        $section.append($table);
      }

      textItems.forEach(function(detail) {
        $section.append(renderTextCompare(detail));
      });

      $content.append($section);
    });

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
