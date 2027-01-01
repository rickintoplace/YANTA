# Einladungen: Termine und Freigaben

## Bedienung

**Jemanden zu einem Termin einladen.** Im Termin gibt es ein Feld „Personen einladen“. Es nimmt einen Namen (wer schon etwas mit dir teilt oder eingeladen war, wird vorgeschlagen) oder eine E-Mail-Adresse. Mit dem Speichern geht die Einladung raus. „Du“ mit dem Häkchen „Ich bin dabei“ erscheint erst, sobald jemand eingeladen ist.

**Wer YANTA nicht nutzt**, bekommt einen Link. Nach dem Speichern bietet YANTA ihn für jede neue Adresse an, zum Kopieren, Teilen oder als Mailentwurf. Antworten geht damit ohne Konto. Für eine Gruppe gibt es einen offenen Link. Wer einen Link hat, kann ihn weitergeben und antworten; solche Antworten sind nicht geprüft.

**Eingeladen werden.** Am Kalender steht eine Zahl, im Kalender erscheint ein Briefumschlag. Dahinter stehen die Karten, zuerst alles, was auf eine Antwort wartet. Antworten mit einem Tipp, auf Wunsch mit kurzer Nachricht. Überschneidungen werden angezeigt. Bei Serien lässt sich im Termin selbst „Nur diesen Termin“ beantworten. Einladungen von Unbekannten stehen bis zur Antwort nur in dieser Liste und nicht im Kalender; die Person lässt sich blockieren.

**Kalender, Ordner oder Notiz teilen.** Im Teilen-Fenster dasselbe Feld, dazu „Ansehen“ oder „Bearbeiten“. Die Person tippt auf „Annehmen“. Rolle ändern und Entfernen geht in derselben Liste. „Per Link teilen“ bleibt für alle anderen.

**Benachrichtigungen bei geschlossener App** lassen sich in der Einladungsliste einschalten (Browser und installierte Web-App). Die Android-App bekommt sie über Firebase, sobald jemand angemeldet ist; nur Android selbst muss das Anzeigen erlauben. Über Google geht dabei nur die Art der Nachricht (`yanta-cloud-worker/src/fcm.js`), nie Absender oder Inhalt. Deshalb steht dort „Neue Einladung“ ohne Namen.

## Aufbau

| Teil | Datei |
| --- | --- |
| Zustellung (Client) | `src/inbox/inbox.js`, Verschlüsselung in `src/inbox/crypto.js` |
| Zustellung (Worker) | `yanta-cloud-worker/src/inbox.js`, Routen `/api/inbox/*` |
| Termine | `src/calendar-mail.js` (Nachrichtentyp `event`) |
| Freigaben | `src/spaces/space-invites.js` (Nachrichtentyp `share`) |
| Gastlinks | `src/calendar-invites.js`, `yanta-cloud-worker/src/calendar-invites.js` |

Jede Nachricht ist ein Kanal zwischen einem Absender, einem Gegenstand und einer Person. Änderungen ersetzen die Nachricht, die Antwort liegt daneben. Beides ist Ende-zu-Ende-verschlüsselt, versiegelt für die Geräteschlüssel beider Seiten. Der Schlüssel eines Kontos wird aus dem Sync-Schlüssel abgeleitet; Geräte mit demselben Tresor teilen ihn. Kann ein Gerät eine Nachricht nicht öffnen, bittet es mit „Noch einmal anfordern“ darum, und die App des Absenders versiegelt sie neu.

Der Worker legt seine Tabellen (`inbox_keys`, `inbox_mail`, `inbox_blocks`) beim ersten Zugriff selbst an. Beim Ausrollen zuerst den Worker, dann den Webclient veröffentlichen: Der alte Worker lehnt Push-Anmeldungen des neuen Clients ab.

Gastlinks und ihre Schlüssel liegen verschlüsselt im Tresor (Map `invites`) und sind auf allen Geräten verwaltbar. Für Einzeltermine laufen sie sieben Tage nach dem Termin ab (mindestens 1, höchstens 365 Tage nach Erstellung), für Serien nach 365 Tagen.

## Was der Server weiß

- Wer wem wann schreibt, bei Freigaben auch welcher Bereich mit welcher Rolle. Nicht, worum es geht.
- Die eingeladene Adresse speichert er nur als HMAC mit dem Serverschlüssel.
- **Ob eine Adresse ein Konto hat, sagt er niemandem.** `lookup` und `send` antworten für jede Adresse gleich; ohne Konto kommen echte, aber unbenutzte Schlüssel zurück. Der Absender erfährt es erst, wenn die Person reagiert, oder wenn beide schon einen Bereich teilen.
- Restrisiko: Wer dieselbe Adresse über Wochen immer wieder abfragt, kann an einem Schlüsselwechsel erkennen, dass dort jemand ein neues Gerät eingerichtet hat. Abfragen sind auf 60 pro Stunde begrenzt.

## Der geteilte Standardkalender

Der Standardkalender hat bei allen die ID `cal_default`. Wird er geteilt, bekommt er beim Empfänger die ID `cal_default_<space>` (`mountedCategoryId` in `src/spaces/space-ids.js`). Ohne das überlagerte er den eigenen Standardkalender, und private Einträge landeten in der Freigabe.

## KI und Pulse

Die Kalendersuche liefert Namen, Rolle, eigene Teilnahme und Antwortstatus, aber keine Adressen. Über `create_event` mit `attendeeNames` öffnet die KI einen Entwurf mit eindeutig erkannten Personen. Eingeladen wird erst, wenn der Nutzer speichert.
