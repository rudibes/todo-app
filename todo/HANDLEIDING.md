# Handleiding: een tweede gebruiker en gedeelde lijsten

Deel A is voor de **beheerder** (wie de add-on heeft geïnstalleerd). Deel B is voor de **nieuwe gebruiker**:
stuur dat deel door, of loop het samen door.

In de stappen staat `https://todo.<jouw-tailnet>.ts.net`: vul daar je eigen adres in
(te zien in de Tailscale-beheeromgeving onder **Services**).

---

## Deel A — voor de beheerder (± 10 minuten)

### A1. Update naar versie 0.6.0
Home Assistant → **Instellingen → Add-ons → Add-on-winkel → ⋮ → Controleren op updates** → open **Todo** → **Bijwerken**.

### A2. Geef jezelf een naam
In de app: menu **⋯ → Gebruikers**. Staat je naam nog op "ik", vul dan bovenaan je naam in en kies **Opslaan**.
Die naam ziet de ander bij lijsten die jij deelt ("Gedeeld door …").
Jij blijft inloggen met het wachtwoord uit de add-on-instellingen; de naam mag je bij het inloggen leeg laten.

### A3. Maak het account aan
Zelfde scherm, **Nieuwe gebruiker**:
1. **Naam**: hiermee logt zij in (hoofdletters maken niet uit).
2. **Wachtwoord**: minstens 8 tekens. Ze kan het daarna zelf wijzigen.
3. **Gebruiker toevoegen**.

Vergeten wachtwoord? **⋯ → Gebruikers → Nieuw wachtwoord** bij haar naam.

### A4. Geef haar toegang via Tailscale
De app is alleen bereikbaar binnen je Tailscale-netwerk. Haar telefoon moet daar dus bij.

1. Ga naar **login.tailscale.com → Users → Invite users** en nodig haar e-mailadres uit.
   (Het gratis abonnement staat een paar gebruikers toe; zie je de knop niet, kijk dan bij **Settings → Plan**.)
2. Zij accepteert de uitnodiging (stap B1 hieronder).
3. Werkt de link bij haar niet, maar bij jou wel? Kijk dan bij **Access controls**. Heb je daar eigen regels,
   zorg dan dat leden de server mogen bereiken, bijvoorbeeld:
   ```json
   { "action": "accept", "src": ["autogroup:member"], "dst": ["tag:homeassistant:*"] }
   ```
   Met de standaardregels hoeft er niets te veranderen.

### A5. Lijsten delen
Open een project → **Bewerken** → zet bij **Delen met** een vinkje bij haar naam. Klaar.

- Zij ziet de lijst onder **Projecten → Gedeeld met mij**, met 👥 erbij.
- Jullie kunnen allebei taken toevoegen, wijzigen, afvinken en verwijderen. Herinneringen gaan naar jullie allebei.
- Naam, groep, sortering en delen past alleen de eigenaar aan.
- Vinkje weg = de lijst verdwijnt bij haar (bij jou blijft alles staan).
- Zij kan zelf ook lijsten met jou delen, op dezelfde manier.

Al het andere is privé: taken zonder project en niet-gedeelde projecten ziet alleen de eigenaar.

---

## Deel B — voor de nieuwe gebruiker (± 15 minuten)

Je krijgt van de beheerder: je **naam** en **wachtwoord** voor de app, en een uitnodiging van **Tailscale** per mail.

### B1. Tailscale op je telefoon (eenmalig)
Tailscale is de "sleutel" waarmee je telefoon veilig bij de todo-app thuis kan.
1. Open de uitnodiging in je mail en klik op **Accept invite**. Log in met je eigen Microsoft- of Google-account.
2. Installeer de app **Tailscale** uit de **Play Store** (iPhone: App Store).
3. Open Tailscale, log in met **hetzelfde** account en tik op **Connect**. Sta de VPN-melding toe.
4. Laat Tailscale aan staan. Hij gebruikt nauwelijks batterij.

### B2. De app openen en installeren
1. Open **Chrome** en ga naar `https://todo.<jouw-tailnet>.ts.net`.
2. Vul je **naam** en **wachtwoord** in → **Inloggen**.
3. Chrome-menu **⋮ → App installeren** (of **Toevoegen aan startscherm**). Nu staat **Todo** tussen je apps.
   Open hem voortaan via dat icoon.
4. Eigen wachtwoord kiezen: **⋯ (rechtsboven) → Wachtwoord wijzigen**.

### B3. Meldingen aanzetten
**⋯ → Meldingen en ochtendoverzicht → Aanzetten** → **Toestaan**. Tik op **Testmelding sturen**: je hoort het meteen.
Hier stel je ook in hoe laat je 's ochtends een overzicht van je dag krijgt.

### B4. Je taken uit Microsoft To Do overzetten
1. **⋯ → Microsoft: agenda en To Do → Koppelen**.
2. Je ziet een **code**. Tik op de link (**microsoft.com/link**), vul de code in en log in met je eigen
   Microsoft-account (hetzelfde als in To Do / Outlook). Bevestig met **Ja / Accepteren**.
3. Terug in de app zie je dat je gekoppeld bent. Tik op **To Do importeren…**.
4. Je ziet al je lijsten. Kies per lijst: **project** (eigen lijst) of **Inbox**, of zet het vinkje uit om
   hem over te slaan. Tik onderaan op **Importeer … taken**.

Alles komt mee: notities, datums, belangrijk, herhalen, herinneringen, stappen en bijlagen.
De app leest alleen; in To Do verandert niets. Dubbel importeren kan niet: wat al is overgezet, wordt overgeslagen.
Je Outlook-agenda staat voortaan ook bovenaan bij **Vandaag**.

> Microsoft stopt op **30 juni 2027** met To Do. Doe dit dus vóór die tijd.

**Geen To Do, maar een lijstje in een mail, notitie of op papier?** Kopieer de tekst, dan
**⋯ → Lijst importeren** → plakken → **Bekijken** → controleren → **Importeer …**. Een regel met "Morgen:", "Maandag:" of
"Juli:" erboven krijgt die datum.

### B5. Zo gebruik je de app
| Wat | Hoe |
|---|---|
| Nieuwe taak | Tik op **+** en typ, bijv. `tandarts bellen morgen 9:00` of `melk #boodschappen` |
| Belangrijk | Zet `!1` erachter (of kies het in de taak) |
| Afvinken | Tik op het rondje, of veeg naar rechts |
| Naar morgen | Veeg naar links |
| Taak aanpassen | Tik op de taak (datum, herhalen, herinnering, stappen, notitie, bijlage) |
| Vandaag | Wat vandaag moet, plus te laat. **Komende**: de komende 2 weken |
| Inbox | Taken zonder datum en zonder project |
| Projecten | Je lijsten. Lijsten die met jou gedeeld zijn: onder **Gedeeld met mij** (👥) |
| Zoeken | Vergrootglas bovenaan |
| Meerdere tegelijk | Houd een taak ingedrukt, tik er meer aan, kies onderaan wat ermee moet |

### B6. Lijsten delen
- **Een lijst van jezelf delen**: open het project → **Bewerken** → **Delen met** → vinkje bij de naam.
- **Een gedeelde lijst** (👥): je kunt taken toevoegen, wijzigen en afvinken. Wil je hem niet meer zien:
  **Info → Stoppen met deze gedeelde lijst**.

### Hulp
- **Link opent niet?** Staat Tailscale aan (sleuteltje in de statusbalk)? Open de Tailscale-app en tik op **Connect**.
- **Bolletje rechtsboven oranje of rood?** Je bent offline. Je kunt gewoon doorwerken; alles wordt bijgewerkt
  zodra je weer verbinding hebt.
- **Wachtwoord vergeten?** Vraag de beheerder om een nieuw wachtwoord.
