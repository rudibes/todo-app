# Wijzigingen

## 0.6.1
- Duidelijker als de server niet te bereiken is: **"Server onbereikbaar"** (of "Geen internet") in plaats van "Offline".
  Tik erop voor uitleg (meestal staat Tailscale uit) en **Opnieuw proberen**.

## 0.6.0 — meerdere gebruikers en gedeelde lijsten
- **Eigen accounts** (menu ⋯ → Gebruikers, alleen voor de beheerder): aanmaken, hernoemen, nieuw wachtwoord, verwijderen.
  Inloggen met naam en wachtwoord; de beheerder laat de naam leeg.
- **Lijsten delen**: project → Bewerken → Delen met. Bij de ander onder **Gedeeld met mij** (👥).
  Samen taken toevoegen, wijzigen en afvinken; herinneringen gaan naar iedereen in de lijst.
- **Stoppen met een gedeelde lijst** (Info → Stoppen met deze gedeelde lijst) en **eigen kopie maken**.
- **Wachtwoord wijzigen** voor andere gebruikers (⋯ → Wachtwoord wijzigen).
- Ochtendoverzicht telt taken uit gedeelde lijsten mee.
- Logt iemand anders in op hetzelfde apparaat, dan wordt de lokale kopie eerst gewist.
- Nieuw: [HANDLEIDING.md](HANDLEIDING.md) met stappen voor beheerder en nieuwe gebruiker.

## 0.5.0 — overzicht
- **Zoekknop** (vergrootglas) bovenaan elk scherm. Vanuit een project zoek je meteen binnen dat project.
- **Projecten verslepen** (Projecten → Volgorde en groepen), ook naar een andere groep; groepen omhoog/omlaag; Sorteer A–Z.
- **Groepen inklappen** in Projecten en in de zijbalk (wordt onthouden).
- **Project archiveren**: verbergt het project; terughalen onderaan bij Projecten → Gearchiveerd.
- **Meerdere taken tegelijk**: lang indrukken (of rechtsklik / menu ⋯ → Meerdere taken selecteren), dan in één keer
  naar vandaag, morgen, een datum, geen datum, een project, belangrijkheid, afvinken of verwijderen. Met ongedaan maken.
- Zoekfilter **Ouder dan 3 mnd** om oude taken op te ruimen.

## 0.4.0
- **Microsoft-koppeling** (menu ⋯ → Microsoft): inloggen met een code bij Microsoft zelf; de app kan alleen lezen.
- **Outlook-agenda** in Vandaag en Komende, elk kwartier bijgewerkt en ook offline zichtbaar.
- **Meldingen bij afspraken**, op het moment dat Outlook herinnert (uit te zetten).
- **Microsoft To Do importeren**: per lijst kiezen (project of Inbox), met voorbeeld vooraf. Neemt notities,
  datums, belangrijkheid, herhaling, herinneringen, stappen, categorieën en bijlagen mee; niets wordt dubbel geïmporteerd.

## 0.3.0
- **Lijst importeren** (menu ⋯): plak een todo-lijst, bijvoorbeeld een mail aan jezelf.
  Dag- en maandkoppen worden datums, opsommingen taken, sub-punten stappen, en koppen als `Kopen:` projecten.
  Je ziet alles eerst en kunt per taak de datum aanpassen of hem overslaan. Wat er al in staat, wordt herkend.

## 0.2.0
- **Stappen** (deeltaken) per taak, met voortgang in de lijst.
- **Herhalen**: dagelijks, werkdagen, wekelijks (op gekozen dagen), maandelijks, jaarlijks of aangepast,
  eventueel gerekend vanaf het afvinken. Ook in de invoerregel: `elke maandag`, `elke 2 weken`, `maandelijks`.
- **Herinneringen** per taak als pushmelding op je telefoon/laptop.
- **Ochtendoverzicht** als pushmelding (tijd instelbaar, standaard 7:30).
- **Labels** (`@thuis`) met filter in Zoeken.
- **Bijlagen**: bestanden en foto's tot 25 MB per bestand.
- **Mijn dag**: taken op Vandaag zetten zonder de datum te wijzigen, plus suggesties.
- **Projecten**: emoji, kleur, groepen, sortering (o.a. handmatig slepen), lijst dupliceren en afdrukken.
- Elke nacht een leesbare export naar de map `share/todo` van Home Assistant (30 dagen bewaard).

## 0.1.0
- Eerste versie (fase 1): slimme invoer, Vandaag, Komende, Inbox, Projecten, Zoeken en filteren,
  afvinken met automatisch archiveren, offline werken, synchronisatie tussen apparaten.
