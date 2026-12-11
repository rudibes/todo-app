# Todo: installatie en gebruik

## 1. Add-on installeren in Home Assistant

1. Ga naar **Instellingen → Add-ons → Add-on-winkel**.
2. Rechtsboven **⋮ → Repositories**, plak de GitHub-link van deze repository en klik **Toevoegen**.
3. Vernieuw de pagina, zoek **Todo** en klik **Installeren** (de eerste keer duurt dit een paar minuten).
4. Tabblad **Configuratie**: vul een **wachtwoord** in (dit gebruik je op je telefoon en laptop). Opslaan.
5. Tabblad **Info**: zet **Toon in zijbalk** aan en klik **Starten**.

Je kunt de app nu al gebruiken via de zijbalk van Home Assistant (daar hoef je niet in te loggen).
Thuis op je wifi werkt ook `http://<ip-van-home-assistant>:8099`, maar dan zonder offline werken en
zonder app-installatie: daarvoor is HTTPS nodig, zie stap 2.

## 2. Van buitenaf bereikbaar met Tailscale (HTTPS)

Tailscale maakt een privé, versleuteld netwerk tussen je apparaten. Er gaat geen poort open in je router.

### Eenmalig instellen
1. Maak een gratis account op **tailscale.com** (inloggen met je Microsoft- of Google-account kan).
2. In Home Assistant: installeer de add-on **Tailscale** (staat standaard in de add-on-winkel), start hem,
   open de **Web UI** en log in met je Tailscale-account.
3. In de Tailscale-beheeromgeving (login.tailscale.com):
   - **DNS**: zet **MagicDNS** en **HTTPS Certificates** aan.
   - **Access controls**: voeg een tag toe, bijvoorbeeld:
     ```json
     "tagOwners": { "tag:homeassistant": ["autogroup:admin"] }
     ```
   - **Services**: maak een service **todo** aan (poort 443, HTTPS).
4. In Home Assistant, configuratie van de **Tailscale**-add-on (YAML-modus):
   ```yaml
   advertise_tags:
     - tag:homeassistant
   services:
     - name: svc:todo
       target: http://127.0.0.1:8099
       protocol: https
       port: 443
   ```
   Herstart de Tailscale-add-on en keur het apparaat goed als host op de **Services**-pagina.
5. De app staat nu op `https://todo.<jouw-tailnet>.ts.net`.

### Telefoon (Android)
1. Installeer de **Tailscale**-app uit de Play Store en log in met hetzelfde account.
2. Open in **Chrome** `https://todo.<jouw-tailnet>.ts.net` en log in (beheerder: naam leeg laten, wachtwoord uit de add-on-instellingen).
3. Chrome-menu **⋮ → App installeren** (of *Toevoegen aan startscherm*).
4. Tip: houd het app-icoon ingedrukt voor de snelkoppeling **Nieuw item**.
5. Delen vanuit een andere app (bijv. een link in Chrome) → kies **Todo** → het wordt een nieuw item.

### Laptop
Installeer Tailscale (Windows/Mac), log in, open dezelfde link. In Chrome/Edge kun je hem ook als app installeren.

## 3. Snel invoeren

| Typ | Betekent |
|---|---|
| `morgen`, `overmorgen`, `vandaag`, `gisteren` | datum |
| `vrijdag`, `op vr`, `volgende maandag` | eerstvolgende dag |
| `12/12`, `12-12-2027`, `12 dec` | vaste datum |
| `over 3 dagen`, `over 2 weken`, `volgende week`, `weekend` | relatief |
| `9:00`, `14u30`, `om 9` | tijd |
| `!1` (of `!`), `!2`, `!3` | hoog, normaal, laag |
| `#auto`, `#verbouwing_keuken` | project (bestaand of nieuw) |
| `@thuis`, `@winkel` | labels |
| `elke dag`, `elke werkdag`, `elke maandag`, `elke 2 weken`, `maandelijks`, `om de week` | herhalen |

Wordt iets ten onrechte herkend? Tik op het label onder het invoerveld, dan blijft het gewone tekst.

Sneltoetsen op de laptop: **N** nieuw item, **/** of **Ctrl+K** zoeken, **1–5** weergaven, **Esc** sluiten.
Op de telefoon: veeg een item **naar rechts** om af te vinken, **naar links** om het naar morgen te verplaatsen.

## 4. Taken verder uitwerken

Tik op een taak om te openen. Daar vind je:
- **Mijn dag**: zet de taak op Vandaag zonder de datum te veranderen. In Vandaag staan ook **suggesties**.
- **Stappen**: deeltaken die je los afvinkt.
- **Herhalen**: na afvinken verschijnt automatisch de volgende.
- **Herinnering**: een melding op een gekozen moment.
- **Labels**, **notitie** en **bijlagen** (bestanden en foto's, alleen met verbinding).

Bij een project (knop **Bewerken**): emoji, kleur, groep, sortering (bij *Handmatig* sleep je met de
puntjes rechts), lijst dupliceren en afdrukken.

## 5. Overzicht houden

- **Zoeken**: het vergrootglas bovenaan. Vanuit een project zoek je binnen dat project.
- **Projecten ordenen**: Projecten → **Volgorde en groepen**. Sleep aan de puntjes, ook onder een andere groepskop.
  Groepen verplaats je met ↑ ↓, **Sorteer A–Z** zet alles per groep op alfabet. Groepskoppen klap je in met een tik.
- **Project archiveren**: in het project → Bewerken → Project archiveren. Terughalen onderaan bij Projecten.
- **Meerdere taken tegelijk**: houd een taak lang ingedrukt (laptop: rechtsklik), tik de andere aan en kies onderin
  wat er moet gebeuren. **Alles** selecteert alles op het scherm.
- **Opruimen**: Zoeken → **Ouder dan 3 mnd** of **Achterstallig**, dan alles selecteren en bijvoorbeeld afvinken of naar een datum.

## 5b. Een lijst importeren (bijv. je todo-mail)

Menu **⋯ → Lijst importeren**. Doe dit het liefst op de laptop: open de mail, klik in de tekst,
**Ctrl+A**, **Ctrl+C**, en plak in het vak met **Ctrl+V**. Kies **Bekijken**.

- Een regel als `14 December maandag` of `Januari 2027:` wordt de datum voor de punten eronder.
- Een punt met een dubbele punt en sub-punten (`Kopen:`) wordt een project; dat kun je ook omzetten naar één taak met stappen.
- Sub-punten onder een gewone taak worden stappen. Lange teksten krijgen een korte titel; de volledige tekst staat in de notitie.
- Taken die er al in staan (zelfde titel) zijn uitgevinkt, dus je kunt dezelfde mail later nog eens plakken.

Er wordt pas iets opgeslagen als je op **Importeer** tikt.

## 5c. Meerdere gebruikers en gedeelde lijsten

Iedereen in huis kan een eigen account krijgen met eigen taken. Lijsten (projecten) deel je met elkaar.
Zie **[HANDLEIDING.md](HANDLEIDING.md)** voor de stappen: deel A voor jou als beheerder, deel B om door te sturen.

- Beheerder: **⋯ → Gebruikers** (account aanmaken, naam, nieuw wachtwoord, verwijderen).
  Zelf log je in met het add-on-wachtwoord; de naam mag leeg blijven.
- Delen: project → **Bewerken → Delen met**. Gedeelde lijsten staan bij de ander onder **Gedeeld met mij** (👥).
- In een gedeelde lijst mag iedereen taken toevoegen, wijzigen en afvinken; herinneringen gaan naar iedereen.
  Naam, groep, sortering en delen past alleen de eigenaar aan.
- Andere gebruikers wijzigen hun wachtwoord zelf via **⋯ → Wachtwoord wijzigen**.
- Microsoft-koppeling, meldingen en ochtendoverzicht zijn per persoon.

## 6. Microsoft: Outlook-agenda en To Do

Menu **⋯ → Microsoft: agenda en To Do → Koppelen**. Je krijgt een code; open **microsoft.com/link**, vul de code in
en log in met je Outlook-account. De app kan alleen **lezen**; hij verandert niets in Outlook of To Do.

- Je afspraken staan bovenaan in **Vandaag** en per dag in **Komende** (elk kwartier bijgewerkt).
- Bij afspraken krijg je een melding op het moment dat Outlook herinnert. Uitzetten kan in hetzelfde scherm.
- **To Do importeren**: kies welke lijsten je overzet en of ze een project worden of naar de Inbox gaan.
  Je kunt dit vaker doen; wat al is overgezet, wordt overgeslagen. Microsoft stopt op 30 juni 2027 met To Do,
  dus doe dit daarvoor.

De add-on gebruikt een eigen app-registratie bij Microsoft. Een andere gebruiken? Vul `microsoft_client_id` in bij de opties.

## 7. Meldingen

Meldingen werken in de **geïnstalleerde app** (via Tailscale), niet via de Home Assistant-zijbalk.
1. Menu **⋯ → Meldingen en ochtendoverzicht → Aanzetten** en sta meldingen toe.
2. Kies **Testmelding sturen** om te controleren.
3. Stel de tijd van het **ochtendoverzicht** in (of zet het uit).

Doe dit op elk apparaat waarop je meldingen wilt krijgen. Tailscale moet op de telefoon aan staan.

## 8. Gegevens en backup

- Alles staat in één database in de add-on (`/data/todo.db`) en gaat mee in de **Home Assistant-backups**.
  Zet je die backups naar OneDrive, dan staat je todo-lijst daar ook.
- Via **⋯ → Exporteren** download je alles als leesbaar JSON-bestand.
- Elke nacht (na 3:00) zet de add-on ook automatisch een export in de map **share/todo** van Home Assistant.
  De laatste 30 dagen blijven bewaard.
- Afgevinkte items gaan na **7 dagen** (instelbaar: `archive_after_days`) naar het archief.
  Je vindt ze terug via **Zoeken → Archief**.

## Opties

| Optie | Uitleg |
|---|---|
| `password` | Wachtwoord om in te loggen op telefoon/laptop. Via de HA-zijbalk is geen wachtwoord nodig. |
| `archive_after_days` | Na hoeveel dagen afgevinkte items naar het archief gaan (standaard 7). |
| `timezone` | Alleen nodig als de tijden van meldingen niet kloppen, bijv. `Europe/Amsterdam`. |
| `microsoft_client_id` | Alleen nodig voor een eigen app-registratie bij Microsoft. |
