# Duell – PvP-Prototyp mit Testgeld

Echte 1-gegen-1-Duelle übers Internet mit vollständiger Geldlogik: Einzahlung, Treuhand pro Duell, Gebühr, Auszahlung mit Freigabe. Alles läuft mit **Testgeld**, es fließt kein echtes Geld.

- **Spieler-App:** `http://<server>/`
- **Admin-Ansicht:** `http://<server>/admin`

## Schnellstart (lokal)

Voraussetzung: Node.js 20 oder neuer.

```bash
npm install
ADMIN_PASSWORD=dein-passwort npm start
```

Dann `http://localhost:3000` in **zwei verschiedenen Browsern** öffnen (oder einmal normal, einmal privat). Lege zwei Konten an, zahle Testgeld ein und such in beiden dasselbe Spiel mit demselben Einsatz.

Ohne `ADMIN_PASSWORD` erzeugt der Server beim Start ein Einmal-Passwort und zeigt es in der Konsole.

Automatischer Test (zwei Spieler, drei Duelle, Auszahlung, Kassenprüfung):

```bash
npm test
```

## Auf Render bringen (kostenlos, mit GitHub)

1. **GitHub:** Neues Repository anlegen (am besten „Private“). Den Inhalt dieses Ordners hochladen, also nicht den Ordner selbst, sondern `package.json`, `render.yaml`, `server/`, `public/` usw. Im Browser geht das mit „Add file › Upload files“.
2. **Render:** Auf render.com mit dem GitHub-Konto anmelden. Dann „New › Blueprint“ wählen, das Repository auswählen und Render den Zugriff erlauben.
3. Render liest `render.yaml` und fragt nach **ADMIN_PASSWORD**. Ein langes, eigenes Passwort eintragen und „Apply“ klicken.
4. Nach 3–5 Minuten läuft die Seite unter `https://duell-….onrender.com`. Die Admin-Ansicht liegt unter `/admin`.
5. **Updates:** Jede Änderung, die im Repository auf `main` landet, lädt die Seite automatisch neu (2–3 Minuten).

Einschränkungen im kostenlosen Tarif: Nach 15 Minuten ohne Besucher schläft der Server ein. Der erste Aufruf danach dauert etwa eine Minute. Ohne `DATABASE_URL` gehen **Konten, Guthaben und Duelle bei jedem Neustart verloren** – deshalb Supabase anschließen (nächster Abschnitt).

## Dauerhafte Datenbank mit Supabase (kostenlos)

Die App nutzt PostgreSQL. Ist die Umgebungsvariable `DATABASE_URL` gesetzt, speichert sie alles dort. Ohne sie läuft ein eingebautes Postgres (PGlite) im Ordner `data/` – gut für lokale Tests.

1. Auf supabase.com ein Projekt anlegen, Region **Frankfurt (eu-central-1)**. Das Datenbank-Passwort notieren.
2. Im Projekt oben auf **Connect** klicken und unter „Session pooler“ die Verbindungsadresse kopieren. Sie sieht so aus:
   `postgresql://postgres.abcdefgh:[YOUR-PASSWORD]@aws-0-eu-central-1.pooler.supabase.com:5432/postgres`
   `[YOUR-PASSWORD]` durch das Passwort ersetzen (ohne eckige Klammern).
3. In Render beim Dienst unter **Environment** eine Variable `DATABASE_URL` mit dieser Adresse anlegen und speichern. Render startet neu.
4. Im Render-Log steht danach `Datenbank: postgres`. Die Tabellen legt die App beim ersten Start selbst an.

Hinweise: Den „Session pooler“ nehmen, nicht „Direct connection“ – Render erreicht die direkte Adresse nicht (nur IPv6). Ein kostenloses Supabase-Projekt pausiert nach 7 Tagen ohne Zugriffe; im Supabase-Dashboard lässt es sich mit einem Klick wieder starten. Backups gibt es im kostenlosen Tarif nicht – vor Echtgeld auf einen bezahlten Tarif wechseln.

## Auf einen Server bringen

Die App ist ein einzelner Node-Prozess mit einer PostgreSQL-Datenbank. Am einfachsten geht es mit einem Anbieter, der Docker oder Node direkt ausführt, zum Beispiel Render, Railway, Fly.io oder Hetzner Cloud.

1. Code in ein Git-Repository legen.
2. Beim Anbieter ein neues Web-Projekt aus dem Repository erstellen. Das `Dockerfile` liegt bei.
3. Umgebungsvariablen setzen: `ADMIN_PASSWORD` (lang und zufällig). `DATABASE_URL` auf eine PostgreSQL-Datenbank (z. B. Supabase) setzen.
4. HTTPS ist bei diesen Anbietern automatisch an. Die App erkennt `https` und nutzt dann `wss` für die Echtzeit-Verbindung.

Wichtig: Nur **eine** Instanz laufen lassen. Warteschlangen und laufende Duelle liegen im Speicher des Prozesses. Für mehrere Server später Redis einbauen.

## Online-Spiele

| Art | Spiele | Datei |
|---|---|---|
| Zug um Zug | Vier gewinnt, Tic-Tac-Toe, Wort-Duell | `server/games/connect4.js`, `ttt.js`, `word.js` |
| Nerven (2 Spieler, Echtzeit) | Nerven-Crash, Wer nimmt den Pot?, Trau dich | `nerve.js`, `foo.js`, `dare.js` |
| Augenmaß und Timing (Runden) | Stoppuhr, Genau die Mitte, Farbgedächtnis, Schätz-Duell, Perfekter Kreis, Bauchgefühl | `augen.js` (Baukasten: `rounds.js`) |
| Mini-Spiele | Chaos-Duell | `chaos.js` |
| Mehrspieler | Bombe weitergeben, Sumo-Ring (bis 6), Schlangen-Arena, Loch-Arena (bis 8) | `bomb.js`, `sumo.js`, `arena.js` |

Bei „Trau dich“, „Wer nimmt den Pot?“ und den Arenen hängt der Gewinn vom Spielverlauf ab. Der gewählte Einsatz ist dort der Höchstbetrag, den man verlieren kann; abgerechnet wird über `payouts()` im jeweiligen Spiel.
Neue Spiele werden nach einem Update automatisch freigeschaltet (Einstellung `games_known`); im Admin abgeschaltete bleiben aus.
Hinweis: Bei Chaos-Duell, Perfekter Kreis und dem Takt in „Bauchgefühl“ meldet das Handy das Ergebnis selbst. Vor Echtgeld absichern oder abschalten.

## Was drin ist

| Bereich | Umsetzung |
| --- | --- |
| Konten | Registrierung mit Geburtsdatum (unter 18 wird abgelehnt) und Bestätigung „18+“. Passwörter mit scrypt gehasht, Bremse gegen Passwort-Raten. |
| Geld | Doppelte Buchführung in Cent: Jede Buchung besteht aus Einträgen, die zusammen 0 ergeben. Konten: `user:<id>`, `escrow:<duell>`, `platform:fees`, `external:<anbieter>`, `hold:withdrawal:<id>`. |
| Treuhand | Beim Duellstart werden beide Einsätze gesperrt. Am Ende bekommt der Sieger den Pot minus Gebühr. Bei Unentschieden bekommt jeder seinen Einsatz minus halbe Gebühr zurück, bei Abbruch alles ohne Gebühr. |
| Einzahlung | Testanbieter: Zahlungen gehen sofort durch. Beträge, die auf ,13 € enden, schlagen zum Testen fehl. Monatslimit des Spielers und Mindest- und Höchstbetrag werden geprüft. |
| Auszahlung | Nur mit geprüfter Identität (`verified`). Der Betrag wird beim Antrag reserviert. Der Admin gibt frei oder lehnt ab, dann kommt das Geld zurück aufs Konto. |
| Spielerschutz | Einzahlungslimit pro Monat, Selbstsperre (24 h, 7 oder 30 Tage), Übersicht über Einzahlungen, Auszahlungen und Spielergebnis. |
| Matchmaking | Eine Warteschlange pro Spiel und Einsatz. Ohne Gegner endet die Suche nach 60 s, ohne dass etwas gebucht wird. |
| Spiele | Vier gewinnt, Tic-Tac-Toe mit Verschwinden, Wort-Duell, dazu Bombe weitergeben und Sumo-Ring für bis zu 6 Spieler. Der Server hält den Zustand und prüft jeden Zug. Beim Wort-Duell verlässt das Lösungswort den Server erst nach dem Ende. |
| Fairness | Zeitlimit pro Zug (20 s). Wer die Verbindung verliert, hat 30 s, um zurückzukommen. Sind beide weg, wird das Duell abgebrochen und die Einsätze gehen zurück. Nach einem Serverneustart werden offene Duelle automatisch erstattet. |
| Auffälligkeiten | Automatische Meldungen bei gleicher IP, auffällig häufiger Paarung, wiederholtem kampflosem Verlieren an denselben Gegner (Geldverschiebung), Auszahlung fast ohne Spiel (Geldwäsche-Muster), großen Auszahlungen und sehr hoher Gewinnquote. |
| Elo | Wertung pro Spieler. Wird angezeigt, aber für die Paarung noch nicht genutzt. |

## Mehrspieler: Bombe weitergeben und Sumo-Ring

- Für bis zu 6 Spieler. Der Server führt die komplette Spiellogik: Bombe und Uhr, beim Sumo-Ring auch die Physik mit 30 Berechnungen pro Sekunde. Die Handys schicken nur Eingaben und zeigen den Zustand an.
- **Bombe weitergeben:** Die Restzeit geht nur in den ersten 3 Sekunden an die Handys, danach nicht mehr. So lässt sie sich auch nicht aus dem Browser auslesen.
- **Warteschlange:** Wer ein Mehrspieler-Spiel startet, wartet bis zu 5 Sekunden auf echte Mitspieler. Bei 6 Spielern geht es sofort los.
- **Demo-Bots:** Nach den 5 Sekunden werden freie Plätze mit Bots aufgefüllt. Die Bots spielen mit Geld aus dem Hauskonto `house:bots`. Vor dem Duell bekommt jeder Bot seinen Einsatz von dort, danach geht sein Kontostand wieder zurück. In der Übersicht siehst du, wie viel die Bots insgesamt gewonnen oder verloren haben.
- **Wichtig: Bei Echtgeld die Bots ausschalten** (Admin › Einstellungen › Demo-Bots). Sonst spielt die Plattform selbst mit. Ohne Bots startet ein Mehrspieler-Duell ab 3 echten Spielern.
- Wer ausscheidet, bekommt sein Ergebnis sofort und kann direkt weiterspielen. Der Rest der Runde läuft ohne ihn weiter. Wer zuletzt übrig ist, bekommt den Pot (alle Einsätze minus Gebühr).
- Test: `node test/multi.js` spielt beide Spiele mit 1 Mensch und 5 Bots durch und macht danach die Kassenprüfung.

## Admin-Ansicht

- **Übersicht:** Kennzahlen des Tages, Gebühren der letzten 14 Tage, Guthaben aller Spieler, Treuhand, laufende Duelle mit Abbrechen-Knopf, Warteschlangen, Auswertung pro Spiel. Die **Kassenprüfung** zeigt rot, sobald eine Buchung nicht aufgeht, ein Konto im Minus ist oder Geld in einem beendeten Duell hängt.
- **Duelle:** Filter nach Status, Spiel und Spieler. Im Detail: Zugverlauf mit Zeitstempeln, IP-Adressen und alle Buchungen.
- **Spieler:** Suche nach Name, ID oder IP. Im Detail: Guthaben, Ergebnis, Gewinnquote, häufigste Gegner, Konten mit gleicher IP, Altersstatus ändern, sperren und entsperren, Guthaben korrigieren (nur mit Grund), interne Notiz.
- **Auszahlungen:** offene Anträge mit Identitätsstatus und offenen Meldungen. Freigeben oder mit Grund ablehnen.
- **Meldungen:** nach Priorität sortiert. Mit Notiz als erledigt markieren.
- **Buchungen:** alle Geldbewegungen mit Filter und CSV-Export, zum Beispiel für den Steuerberater.
- **Einstellungen:** Wartungsmodus, Gebühr, Einsätze, aktive Spiele, Ein- und Auszahlungsgrenzen, Zeitlimits.
- **Protokoll:** jede Admin-Aktion und wichtige Spieler-Aktionen wie Limits und Selbstsperre.

## Projektaufbau

```
server/
  index.js        HTTP-API (Spieler + Admin) und Start
  db.js           PostgreSQL (Supabase) bzw. eingebautes PGlite, Schema, Einstellungen
  wallet.js       Buchführung, Treuhand, Ein-/Auszahlung, Kassenprüfung
  payments.js     Zahlungsanbieter-Schnittstelle (Testanbieter)
  matchmaking.js  WebSocket, Warteschlangen, laufende Duelle, Abrechnung
  flags.js        Erkennung von Auffälligkeiten
  auth.js         Konten und Sitzungen
  games/          Spiellogik (connect4, ttt, word, bomb, sumo)
public/
  index.html, app.js      Spieler-App
  multi.js                Ansichten für Bombe und Sumo
  admin.html, admin.js    Admin-Ansicht
test/smoke.js     End-to-End-Test (Duelle zu zweit)
test/multi.js     Test für Mehrspieler-Duelle mit Bots
```

Ein neues Spiel braucht eine Datei in `server/games/` mit `create()`, `view(state, seat)` und `move(state, seat, data)`, außerdem einen Eintrag in `games/index.js` und eine Darstellung in `public/app.js`.

## Was vor Echtgeld noch fehlt

1. **Rechtliche Freigabe** jedes Spiels durch einen Fachanwalt für Glücksspielrecht.
2. **Echter Zahlungsanbieter:** eine neue Klasse in `payments.js`. Einzahlungen erst im **Webhook** gutschreiben, nie direkt. Stripe schließt Geschicklichkeitsspiele mit Geldpreisen aus, deshalb einen auf Gaming spezialisierten Anbieter suchen.
3. **Ausweisprüfung (KYC)** über einen Anbieter wie IDnow oder Veriff. Dessen Ergebnis setzt `age_status = 'verified'`. Bei Echtgeld sollte das vor der ersten Einzahlung passieren, nicht erst vor der Auszahlung.
4. **Datenbank-Backups:** Supabase auf einen bezahlten Tarif mit täglichen Backups umstellen.
5. **Admin-Zugang** mit eigenen Konten, Zwei-Faktor-Anmeldung und Rollen (Support, Finanzen) statt einem gemeinsamen Passwort.
6. **Limits nach Vorschrift:** Erhöhungen eines Einzahlungslimits erst nach 7 Tagen wirksam. Im Prototyp gelten sie sofort, werden aber protokolliert.
7. **Rechtstexte:** AGB mit Gebühr und Regeln je Spiel, Datenschutz und Impressum.
8. **Bessere Bot-Erkennung:** Reaktionszeiten aus dem Zugverlauf auswerten, Geräte-Fingerprint.
9. **Mehrere Server:** Warteschlangen und Duelle über Redis teilen.
