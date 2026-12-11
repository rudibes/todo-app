# Todo (Home Assistant-add-on)

Snelle todo-app voor telefoon en laptop: notities per dag en belangrijkheid, lijstjes per project,
zoeken en filteren, offline werken. Draait als add-on op je eigen Home Assistant.

Zie [todo/DOCS.md](todo/DOCS.md) voor installatie en gebruik.

## Ontwikkelen

```bash
# server starten (data komt in ./data)
TODO_PASSWORD=test node todo/app/server/index.js
# tests
node --test tests/*.test.mjs
```

Geen externe pakketten: alleen Node.js ≥ 22.13 (ingebouwde SQLite).

## Fases
1. ✅ Basis: invoer, weergaven, zoeken/filteren, archief, offline, synchronisatie
2. ✅ Stappen, herhalen, herinneringen, labels, bijlagen, Mijn dag, projectgroepen, ochtendoverzicht, nachtelijke export
3. ✅ Outlook: agenda, meldingen bij afspraken, import uit Microsoft To Do en uit een todo-mail (plakken)
4. Delen vanuit Android (basis al aanwezig), Home Assistant-koppelingen
5. ✅ Meerdere gebruikers met gedeelde lijsten
