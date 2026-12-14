# Termine und Einladungen

## Bedienung

Bei einem neuen Termin ist unter **Teilnehmer** der Eintrag **Du** vorausgewählt. Wer nur organisiert, kann das Häkchen dort entfernen. Unter **Teilnehmer → Einladen** lassen sich die Mitglieder des ausgewählten Kalenders hinzufügen. Bei mehr als vier verfügbaren Personen erscheint ein Suchfeld. Mit **Fertig** wird die Auswahl in den Entwurf übernommen. Änderungen an der Liste und an Notizverknüpfungen werden mit dem Termin gespeichert. Notiztexte behalten ihre eigene automatische Speicherung. Eine Antwort auf eine Einladung wird direkt abgeschickt.

Für Gäste unter **Einladen** die Option **Nach dem Speichern per Link oder E-Mail einladen** wählen. In einem privaten Kalender genügt **Weiter**. Nach dem Speichern öffnet sich die Linkverwaltung. Persönliche Links führen genau eine Antwort, auch wenn sie in einem zweiten Browser geöffnet werden. Bei einem offenen Link erhält jeder Browser eine eigene Kennung. Mit **Mail öffnen** öffnet sich ein Entwurf im Mailprogramm. Der Versand erfolgt dort.

Wer einen vollständigen Link hat, kann den Termin lesen und antworten. Auch ein persönlicher Link kann weitergeleitet werden. YANTA kennzeichnet Gäste daher als ungeprüft. Gäste sehen Titel, Zeit, Ort, Beschreibung, Absagestatus und gegebenenfalls die Serienregel. Die Gastansicht enthält keine Notizen, Erinnerungen oder weiteren Teilnehmer. Gastlinks gelten bei Serien für die ganze Serie. Einzelne Abweichungen werden auf der Gastseite nicht dargestellt.

Für Einzeltermine laufen Links normalerweise sieben Tage nach dem Termin ab, frühestens nach einem Tag und spätestens nach 365 Tagen ab Erstellung. Serienlinks gelten 365 Tage. Der Worker akzeptiert bis zu 100 Antworten pro offenem Link. Über **Gäste einladen → Widerrufen** lässt sich der Zugriff früher beenden.

## Betrieb und Datenhaltung

Vor dem Einsatz müssen die Tabellen aus `yanta-cloud-worker/schema.sql` angelegt und der aktualisierte Worker sowie der Webclient veröffentlicht werden. Der Worker stellt die Routen unter `/api/calendar-invites/` bereit. Bei separaten App- und API-Domains müssen die App-Origin und die Cloud-API-Basis zum jeweiligen Deployment passen.

Interne Einladungen laufen über den geteilten Kalender. Der Worker ordnet Antworten über das angemeldete Konto der Matrix-ID zu. Mitglieder mit Lesezugriff können so für sich antworten. Antworten für einzelne Vorkommen haben Vorrang vor der Antwort zur Serie.

Die Gastlinks werden auf dem einladenden Gerät verwaltet. Der Schlüssel steht im URL-Fragment und wird nicht als Teil der Anfrage an den Worker geschickt. Zum Erstellen und Verwalten ist eine Cloud-Anmeldung erforderlich. Gäste können ohne Konto antworten. Der Browser speichert die Kennung für spätere Änderungen an einer offenen Antwort im lokalen Speicher.

YANTA prüft bei sichtbarer App etwa einmal pro Minute sowie nach Kalenderänderungen und bei Rückkehr in die App auf neue Antworten. Die Hinweise erscheinen in der App. Aktualisierungen und Widerrufe von Gastlinks benötigen eine Verbindung vom verwaltenden Gerät. Vor dem Löschen der lokalen App-Daten sollten aktive Gastlinks widerrufen werden, da ihre Verwaltungsschlüssel nur dort liegen.

## AI und Pulse

Die Kalendersuche liefert Namen, Rolle, eigene Teilnahme und Antwortstatus. Der Morning Brief und die Meetingvorbereitung verwenden dieselben Angaben. Individuell bearbeitete Starter-Routinen bleiben erhalten. Die AI kann über `create_event` mit `attendeeNames` einen Entwurf öffnen. Eindeutige Namensübereinstimmungen werden vorausgewählt. Der Nutzer prüft und speichert den Entwurf.
