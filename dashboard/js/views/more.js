// More: profile-aware directory of the remaining sections (spec section 5).
// Household: Photos, Music, Cameras, Watering, Chores, Lists, Cellar.
// Bedroom: everything else close at hand while the bedside nav stays five
// items wide. hideTabs (helen_ian hides chores) removes a tile here too.
(function () {
  'use strict';
  var V = { el: null };
  var TILES = {
    photos: { icon: 'photo', label: 'Photos', sub: 'The frame album' },
    music: { icon: 'music', label: 'Music', sub: 'Sonos speakers' },
    cameras: { icon: 'camera', label: 'Cameras', sub: 'Around the property' },
    watering: { icon: 'grass', label: 'Watering', sub: 'Front retic schedule' },
    tasks: { icon: 'tasks', label: 'Chores', sub: 'Who\u2019s doing what' },
    shopping: { icon: 'cart', label: 'Lists', sub: 'Shopping and reminders' },
    cellar: { icon: 'wine', label: 'Cellar', sub: 'The wine inventory' },
    calendar: { icon: 'calendar', label: 'Calendar', sub: 'Family schedule' },
    lights: { icon: 'bulb', label: 'Lights', sub: 'Every room' },
    aircon: { icon: 'thermo', label: 'Aircon', sub: 'Both units, all zones' },
    security: { icon: 'shield', label: 'Security', sub: 'Doors, garage, sensors' },
    home: { icon: 'calendar', label: 'Today', sub: 'Clock, weather and mail' }
  };
  var HOUSEHOLD = ['photos', 'music', 'cameras', 'watering', 'tasks', 'shopping', 'cellar', 'home'];
  var BEDROOM = ['calendar', 'lights', 'aircon', 'security', 'cameras', 'watering', 'shopping', 'cellar', 'tasks'];
  App.register('more', {
    show: function (el) { V.el = el; paint(el); },
    resume: function (el) { V.el = el; paint(el); }
  });
  App.on('data', function () { if (App.current === 'more' && V.el) paint(V.el); });
  function paint(el) {
    var C = window.HACONFIG;
    var prof = C.profile();
    var ids = prof.kind === 'household' ? HOUSEHOLD : BEDROOM;
    var hide = prof.hideTabs || [];
    el.innerHTML = '<div class="rms-head"><h1 class="serif">More</h1><span>' + (prof.kind === 'household' ? 'The rest of the household sections' : 'Everything else, close at hand') + '</span></div>' +
      '<div class="more-grid">' + ids.filter(function (id) { return hide.indexOf(id) < 0 && App.views[id]; }).map(function (id) {
        var t = TILES[id];
        // NOTE: no .card class here - base.css `button.card { display:block }`
        // outranks .more-tile's grid and concatenated title+subtitle.
        return '<button class="more-tile" data-goview="' + id + '">' + App.icon(t.icon, 34) +
          '<b>' + t.label + '</b><span>' + t.sub + '</span></button>';
      }).join('') + '</div>';
    App.$$('[data-goview]', el).forEach(function (b) {
      b.addEventListener('click', function () { App.go(b.dataset.goview); });
    });
  }
})();
