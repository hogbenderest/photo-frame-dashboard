// Rooms: the full room directory (Living Room spec section 3: "The six rooms
// are Overview favourites, not the entire house"). Stable groups, the same
// card semantics as the Overview grid, same popups. Never reorders.
(function () {
  'use strict';
  var $ = App.$;
  var V = { el: null };
  var GROUPS = [
    { name: 'Around the house', ids: ['patio', 'frontlounge', 'family', 'kitchen', 'dining', 'theatre'] },
    { name: 'Bedrooms', ids: ['helen_ian', 'alexa', 'kyle', 'marcus', 'connor'] },
    { name: 'Upstairs', ids: ['study', 'upstairs'] }
  ];
  App.register('rooms', {
    show: function (el) { V.el = el; paint(el); },
    resume: function (el) { V.el = el; paint(el); }
  });
  App.on('data', function () { if (App.current === 'rooms' && V.el) paint(V.el); });
  function paint(el) {
    el.innerHTML = '<div class="rms-head"><h1 class="serif">Rooms</h1><span>Every configured room, in stable groups</span></div>' +
      GROUPS.map(function (g) {
        var cards = g.ids.map(function (k) { return window.HACONFIG.rooms[k] ? App.roomCardHTML(k) : ''; }).join('');
        if (!cards) return '';
        return '<section class="rms-group"><h2 class="rms-gname">' + g.name + '</h2><div class="rms-grid">' + cards + '</div></section>';
      }).join('');
    App.$$('[data-roomcard]', el).forEach(function (b) {
      b.addEventListener('click', function () { App.roomDialog(b.dataset.roomcard); });
    });
  }
})();
