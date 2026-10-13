/**
 * German translation of the OpenSafety operations guide.
 *
 * Identifiers stay verbatim — permission names, environment variables, CLI
 * commands and library names are things the reader types or greps, so
 * translating them would make the documentation wrong rather than helpful.
 */

import type { LocaleDoc } from './en'

export const de: LocaleDoc = {
  meta: {
    title: 'OpenSafety — Betriebshandbuch',
    description:
      'Dokumentation für jede Ebene von OpenSafety: Prüfer vor Ort, Führungskraft, Instanzadministrator, Plattformbetreiber und Systembetreiber.',
  },

  brand: {
    name: 'OpenSafety',
    sub: 'Betriebshandbuch',
  },

  langSwitcherLabel: 'Sprache',

  nav: {
    groups: [
      {
        label: 'Start',
        items: [
          { href: '#overview', text: 'Überblick' },
          { href: '#levels', text: 'Ebene auswählen' },
        ],
      },
      {
        label: 'Nach Rolle',
        items: [
          { href: '#inspector', text: 'Prüfer', level: '1' },
          { href: '#supervisor', text: 'Führungskraft', level: '2' },
          { href: '#admin', text: 'Instanzadministration', level: '3' },
          { href: '#platform', text: 'Plattformbetrieb', level: '4' },
          { href: '#operator', text: 'Systembetrieb', level: '5' },
        ],
      },
      {
        label: 'Referenz',
        items: [
          { href: '#request-path', text: 'Anfragepfad' },
          { href: '#tenancy', text: 'Mandantentrennung' },
          { href: '#troubleshooting', text: 'Fehlersuche' },
          { href: '#roles-matrix', text: 'Rollen' },
          { href: '#config', text: 'Konfiguration' },
          { href: '#scripts', text: 'Skripte' },
        ],
      },
    ],
  },

  hero: {
    eyebrow: 'OpenSafety',
    h1: 'Eine Plattform, fünf Verantwortungsebenen.',
    lede: 'OpenSafety ist ein auf den Außeneinsatz ausgerichtetes System für Sicherheitsarbeit: Prüfungen, Korrekturmaßnahmen und Compliance-Berichte. Derselbe Code läuft als einzelne Installation auf einer SQLite-Datei oder als Multi-Mandanten-Cloud, in der jeder Kunde eine abgeschottete Instanz erhält.',
    lede2:
      'Da die Leserschaft von einer behandschuhten Hand mit Telefon bis zur Plattformingenieurin reicht, die eine Flotte wieder in Betrieb bringt, ist dieses Handbuch nach Ebenen gegliedert. Wählen Sie unten Ihre Ebene und lesen Sie nur diese — die tieferen Ebenen setzen die darüber voraus.',
    facts: [
      'Bun + Hono + Drizzle',
      'SQLite oder PostgreSQL',
      'PWA auf React 19, offlinefähig',
      'English · Polski · Deutsch · Español · العربية',
    ],
    noteTitle: 'Neu hier?',
    noteBody:
      '`bun install && bun run setup && bun run dev`, danach `http://localhost:5173` öffnen. Anmelden als `anna@opensafety.dev` / `safety2026`. Die Seed-Daten erzeugen 3 Standorte, 5 Vorlagen, rund 110 Prüfungen und rund 220 Korrekturmaßnahmen, sodass alle Diagramme und Warteschlangen schon gefüllt sind.',
  },

  levels: {
    eyebrow: 'Ebene auswählen',
    h2: 'Wo gehören Sie hin?',
    note: 'Der Zugriff in OpenSafety richtet sich nach **Berechtigungen**, nicht nach der Stellenbezeichnung. Eine Rolle ist lediglich ein benannter Bündel von Berechtigungen, und benutzerdefinierte Rollen sind gewöhnliche Berechtigungsmengen. Im Zweifel eine Ebene tiefer anfangen als nötig.',
    items: [
      {
        n: '1',
        title: 'Prüfer vor Ort',
        desc: 'Führt Prüfungen durch, beantwortet Fragen, fotografiert Nachweise und meldet Korrekturmaßnahmen. Funktioniert offline. 11 Berechtigungen.',
      },
      {
        n: '2',
        title: 'Führungskraft / Manager',
        desc: 'Alles, was ein Prüfer kann, plus Verifikation geschlossener Maßnahmen, Vorlagenbearbeitung, Standortverwaltung und Zugriff auf den Audit Trail. 21 Berechtigungen.',
      },
      {
        n: '3',
        title: 'Instanzadministrator',
        desc: 'Verantwortet eine Kundeninstanz: Personalverzeichnis, benutzerdefinierte Rollen, MFA-Richtlinie, SSO-Verbindungen, API-Tokens, Webhooks und wiederkehrende Zeitpläne. 30 Berechtigungen.',
      },
      {
        n: '4',
        title: 'Plattformbetreiber',
        desc: 'Führt die Multi-Mandanten-Cloud: Instanzen bereitstellen, Tarife und Kontingente setzen, Funktionsrechte umschalten, Mandanten löschen und fehlgeschlagene Jobs erneut anstoßen.',
      },
      {
        n: '5',
        title: 'Systembetreiber / Entwickler',
        desc: 'Installiert und betreibt die Plattform: Datenbank-Engines, Migrationen, Skalierung mit Redis, Hintergrundprozesse, Konfiguration und die Prüfsuite.',
      },
    ],
  },

  inspector: {
    eyebrow: 'Ebene 1 · Prüfer vor Ort',
    h2: 'Eine Prüfung durchführen',
    note: 'Die Rolle Prüfer umfasst 11 Berechtigungen: Lesezugriff auf Standorte, Vorlagen, Prüfungen, Maßnahmen und Berichte sowie die Möglichkeit, eine Prüfung durchzuführen, zu exportieren und eine Maßnahme zu melden.',
    cards: [
      {
        title: 'Was Sie tun können',
        body: 'Eine Prüfung aus einer Vorlage starten, jeden Fragentyp beantworten, Fotos anhängen, zur Bewertung einreichen, den eigenen Bericht lesen und aus jedem Nichterfüllten Korrekturmaßnahmen melden.',
      },
      {
        title: 'Arbeiten offline',
        body: 'Jede Antwort geht zuerst in eine lokale Warteschlange und wird danach synchronisiert. Bricht die Verbindung während der Prüfung ab, arbeiten Sie einfach weiter — nichts geht verloren, und erneutes Senden ist idempotent.',
      },
    ],
    lifecycleTitle: 'Ablauf einer Prüfung',
    lifecycle: [
      {
        h: 'Aus einer Vorlage starten',
        p: 'Die Vorlage wird **unveränderlich auf die Prüfung eingefroren**. Eine spätere Änderung der Vorlage kann keinen historischen Bericht mehr verändern.',
      },
      {
        h: 'Schrittweise beantworten',
        p: 'Acht Fragentypen: Ja/Nein, Bewertung 1–5, Auswahl, Zahl, Text, Datum, Foto, Unterschrift. Pflicht-, Nicht-anwendbar-, Kritisch- und Gewichtungsregeln setzt die Engine durch, nicht die Konvention.',
      },
      {
        h: 'Offline-first speichern',
        p: 'Jede Antwort trägt die Gerätezeit. Der Server wendet Last-Write-Wins an und liefert bei veralteter Kopie `conflict: true` samt maßgeblichen Wert zurück — Ihre Arbeit wird nie still überschrieben.',
      },
      {
        h: 'Einreichen und bewerten',
        p: 'Die gewichtete Bewertung ergibt je Frage Erfüllt/Nicht erfüllt und kennzeichnet jeden kritischen Fehler. Nichterfüllte Punkte können Korrekturmaßnahmen automatisch auslösen, mit nach Schwere zugewiesener Person und Frist.',
      },
      {
        h: 'Übergeben',
        p: 'Eine gelöste Maßnahme geht zur **Verifikation** an eine Führungskraft — Prüfer können ihre eigene Behebung nicht abnehmen.',
      },
    ],
    noteTitle: 'Das Anlegen einer Prüfung ist gefahrlos wiederholbar',
    noteBody:
      'Jede Prüfung trägt eine auf dem Gerät erzeugte `clientId`. Bricht die Verbindung nach dem Tippen auf Start ab und Sie tippen erneut, erhalten Sie dieselbe Prüfung statt eines Duplikats.',
  },

  supervisor: {
    eyebrow: 'Ebene 2 · Führungskraft / Manager',
    h2: 'Verantworten Sie das Ergebnis, nicht nur die Daten',
    note: 'Die Rolle Manager ergänzt 10 Berechtigungen: Standort- und Vorlagenverwaltung, Maßnahmenverwaltung und **Verifikation**, Audit-Lesen und -Export, Berichtsexport, wiederkehrende Zeitpläne sowie Lesezugriff auf API-Schlüssel.',
    verifyTitle: 'Die Verifikation ist die Kontrolle, auf die es ankommt',
    verifyBody:
      'Eine Maßnahme durchläuft `offen → in Bearbeitung → blockiert → gelöst → verifiziert → geschlossen`. Jeder kann eine Maßnahme als gelöst markieren, aber **verifizieren** darf sie nur eine Führungskraft — ein unabhängiger Blick, der bestätigt, dass die Behebung tatsächlich erfolgt ist. Ohne diesen Schritt ist der gesamte Korrekturzyklus Theater.',
    moreTitle: 'Was Führungskräfte außerdem verantworten',
    cards: [
      {
        title: 'Vorlagen und Standorte',
        body: 'Checklisten bauen und versionieren, Gewichte und kritische Punkte setzen, eine bewährte Vorlage duplizieren, alte archivieren und QR-Etiketten für Geräte und Orte drucken.',
      },
      {
        title: 'Analysen',
        body: 'Compliance-Trend über die Zeit, Standortvergleich, Verteilung nach Schwere, Überwachung überfälliger Punkte und ein Live-Aktivitätsfeed, der per SSE mit fortschreitender Arbeit aktualisiert wird.',
      },
      {
        title: 'Wiederkehrende Prüfungen',
        body: 'Zeitpläne nach RRULE definieren (`FREQ`, `BYDAY`, `INTERVAL`, `MONTHLY`). Ein Hintergrundprozess materialisiert sie zur richtigen Zeit zu echten Prüfungen.',
      },
      {
        title: 'Audit und Export',
        body: 'Den manipulationssicheren Verlauf lesen, Prüfungen und Maßnahmen als CSV exportieren und die Hash-Kette verifizieren, um zu belegen, dass nichts hinter Ihrem Rücken umgeschrieben wurde.',
      },
    ],
    ladderTitle: 'Die Rollenleiter',
    ladderNote:
      'Rollen sind streng verschachtelt — jede ist die vorige plus mehr. Der Balken zeigt, wie viele der 34 Katalogberechtigungen die jeweilige Vorlage gewährt.',
    ladder: [
      { label: 'Betrachter', n: 7 },
      { label: 'Prüfer', n: 11 },
      { label: 'Manager', n: 21 },
      { label: 'Administrator', n: 30 },
    ],
    ladderFootnote:
      'Die Balken sind auf die 30 Berechtigungen eines Administrators skaliert. Vier Katalogeinträge — `org:billing`, `scim:read`, `scim:provision`, `platform:manage` — gehören zu keiner Vorlage und sind nur über eine benutzerdefinierte Rolle oder einen Plattformadministrator erreichbar.',
  },

  admin: {
    eyebrow: 'Ebene 3 · Instanzadministrator',
    h2: 'Eine Kundeninstanz betreiben',
    note: 'Eine Instanz ist die abgeschottete Welt eines Kunden: eigene Benutzer, Standorte, Vorlagen, Prüfungen, Audit-Kette, Kontingent und Branding. Administratoren ergänzen 9 Berechtigungen für Personen, Integrationen und Instanzeinstellungen.',
    cards: [
      {
        title: 'Personen und Rollen',
        body: 'Mitglieder einladen und entfernen, Rollen ändern und benutzerdefinierte Rollen als beliebige Berechtigungsmengen anlegen. Der letzte aktive Administrator kann weder herabgestuft noch entfernt werden — genau diese Sperre verhindert, dass ein Mandant sich aus seiner eigenen Verwaltung aussperrt.',
      },
      {
        title: 'Mehrfaktorauthentifizierung',
        body: 'Bei der TOTP-Einrichtung wird ein funktionierender Code nachgewiesen, bevor der Faktor aktiviert wird, danach folgen acht einmalig nutzbare Wiederherstellungscodes. `mfaRequired` erzwingt den zweiten Faktor für alle.',
      },
      {
        title: 'SSO / OIDC',
        body: 'Ein vollständiger Relying Party: Discovery, PKCE S256, State und Nonce, ID-Token-Prüfung gegen JWKS, optionale Just-in-Time-Bereitstellung und domänenbasierte Zuweisung. Das Speichern einer Verbindung führt eine echte Discovery aus, sodass ein Tippfehler in der Issuer-URL sofort auffällt.',
      },
      {
        title: 'API-Tokens',
        body: 'Bearer-Tokens `os_pat_…` mit expliziten Scopes und Ablauf ausstellen. Das Geheimnis wird genau einmal angezeigt; die Liste zeigt nur ein Präfix. Ohne Ausfallzeit rotieren und widerrufen.',
      },
      {
        title: 'Webhooks',
        body: 'Signierte Zustellungen mit `X-OpenSafety-Signature` (HMAC-SHA256), Replay-Fenster, exponentiellem Backoff, Zustellprotokoll und manueller Wiederholung. Ziele werden bei der Registrierung *und* bei der Zustellung gegen SSRF geprüft.',
      },
      {
        title: 'Audit und GDPR-Export',
        body: 'Hash-Kette verifizieren und die exakte Sequenznummer des ersten Bruchs ablesen. Ein signiertes, maschinenlesbares Archiv aller zur Instanz gehaltenen Daten exportieren.',
      },
    ],
    noteTitle: 'MFA richtig erzwingen',
    noteBody:
      'Mit aktivem `mfaRequired` stellt der Server eine **eingeschränkte** Sitzung aus: Das Access-Token trägt `mfa: false`, und jede Route außerhalb des MFA-Ablaufs antwortet mit `403 mfa_required`. Die Benutzerin löst das über `POST /api/mfa/challenge` mit einem TOTP- oder Wiederherstellungscode auf, wodurch die Sitzung hochgestuft wird. SSO-Benutzer erhalten dieselbe eingeschränkte Sitzung — ein Identitätsanbieter belegt nur den ersten Faktor.',
  },

  platform: {
    eyebrow: 'Ebene 4 · Plattformbetreiber',
    h2: 'Die Flotte betreiben',
    note: 'Nur in einer Multi-Mandanten-Installation relevant. Plattformbetreiber sind mit `users.isPlatformAdmin` markiert und handeln über `/api/platform`, das bewusst außerhalb jeder Instanzgrenze liegt.',
    cards: [
      {
        title: 'Instanzen bereitstellen',
        body: 'Eine Instanz mit eigenem Slug, Tarif, Kontingent, Funktionsflags, Branding, Standardsprache und Datenregion anlegen. Drei Isolationsmodi sind modelliert: `shared` über Zeilenabgrenzung, ein eigenes PostgreSQL-`schema` oder eine eigene `database`.',
      },
      {
        title: 'Tarife, Limits und Funktionsrechte',
        body: 'Tarifgrenzen für Plätze, Standorte, Prüfungen pro Monat, Speicher, Webhooks und API-Aufrufe sowie Flags für SSO, SCIM, MFA-Pflicht, Freigaben, White Labeling, Datenstandort und API-Zugriff. Ein Downgrade wirkt ab der nächsten Anfrage.',
      },
      {
        title: 'Lebenszyklus',
        body: 'Eine Instanz suspendieren, um sie einzufrieren, sie schließen, um die Beziehung zu beenden, oder eine Löschung planen. Die Löschung läuft asynchron und ist abbrechbar, bis der Hintergrundprozess sie übernimmt.',
      },
      {
        title: 'Jobs',
        body: 'Jede Hintergrundaufgabe — Export, Webhook-Zustellung, Zeitplanmaterialisierung, Aufbewahrungsdurchlauf, Instanzlöschung — ist eine Zeile in einer Queue mit atomarer Übernahme. Queue einsehen und fehlgeschlagene Jobs aus der Konsole erneut anstoßen.',
      },
    ],
    noteTitle: 'Eine suspendierte Instanz ist keine gelöschte',
    noteBody:
      'Eine suspendierte oder löschende Instanz lehnt jede Anfrage ab außerhalb des Control-Plane-Verkehrs. Benutzer behalten ihre Daten und ihre Audit-Kette; wann diese Daten tatsächlich verschwinden, entscheidet der Betreiber.',
  },

  operator: {
    eyebrow: 'Ebene 5 · Systembetreiber / Entwickler',
    h2: 'Installieren, skalieren, verifizieren',
    note: 'Insgesamt zehn Laufzeitabhängigkeiten — vier serverseitig, sechs clientseitig. Der Redis-Client ist von Hand über RESP2 geschrieben, sodass gemeinsames Pub/Sub und flottenweite Rate-Limits kein Paket kosten.',
    shapesTitle: 'Drei Installationsformen',
    cards: [
      {
        title: 'Ein Prozess',
        body: '`bun run build && bun run start`. Bun liefert API und gebaute SPA auf einem Port. SQLite im WAL-Modus, Hintergrundprozess im selben Prozess. Das ist der Standard und braucht keine externen Dienste.',
      },
      {
        title: 'PostgreSQL-Cloud',
        body: '`DB_DRIVER=postgres POSTGRES_URL=… bun run db:migrate:pg`. Pool mit Job-Übernahme über `SKIP LOCKED`, native Enums, `jsonb`, zusammengesetzte Indizes für mandantenbezogene Listen und eine optionale Lese-Replik.',
      },
      {
        title: 'Flotte',
        body: '`REDIS_URL` setzen und beliebig viele API-Prozesse starten, dazu ein separater `bun run worker`. Live-Events und Rate-Limits werden flottenweit statt prozesslokal.',
      },
    ],
    noteTitle: 'Redis steht nie auf dem kritischen Pfad',
    noteBody:
      'Ist Redis nicht erreichbar, liefert die API weiterhin mit lokaler Verteilung und lokalen Limits aus, und `/api/ready` meldet den Event-Bus als nicht erreichbar, statt Gesundheit vorzutäuschen. Degradiert, nicht ausgefallen.',
    checklistTitle: 'Bevor Sie das ins Netz geben',
    checklist: [
      '`JWT_SECRET` — der Start meldet, ob es noch der Entwicklungsplatzhalter ist.',
      '`ENCRYPTION_KEY` — verschlüsselt OIDC-Client-Secret, TOTP-Seeds und Webhook-Signaturgeheimnisse im Ruhezustand.',
      '`NODE_ENV=production` — aktiviert die CSP, die der Vite-Dev-Server nicht verträgt.',
      '`PUBLIC_ORIGIN` — zusätzlich für OIDC erforderlich. Die OAuth-`redirect_uri` muss exakt einem registrierten Wert entsprechen, sie wird daher konfiguriert statt aus dem `Host`-Header der Anfrage abgeleitet.',
      '`TRUST_PROXY=1` — nur hinter einem echten Reverse Proxy. Dann liest das Rate-Limit weitergeleitete IPs statt der Socket-Adresse.',
    ],
  },

  requestPath: {
    eyebrow: 'Referenz',
    h2: 'Was mit einer Anfrage geschieht',
    note: 'Jeder `/api`-Aufruf durchläuft diese sechs Stufen der Reihe nach. Die meisten verwirrenden Verhaltensweisen — eine unerwartete 404, eine 403, die scheinbar nichts mit dem Klick zu tun hat — erklärt sich durch eine davon.',
    stages: [
      {
        h: 'Instanz auflösen',
        p: 'Die Anfrage wird genau einem Kunden zugeordnet. Suspendierte und löschende Instanzen lehnen alles außer Control-Plane-Verkehr ab.',
      },
      {
        h: 'Authentifizieren',
        p: 'Cookie-Sitzung, API-Token per `Authorization: Bearer` oder SCIM-Servicekonto-Token. Ein Token erhält nie mehr Autorität als seine eigenen Scopes und funktioniert nicht mehr, sobald sein Besitzer die Instanz verlässt.',
      },
      {
        h: 'Autorisieren',
        p: 'Eine Berechtigungsprüfung — kein Vergleich von Rollennamen. Benutzerdefinierte Rollen bestehen exakt dieselben Prüfungen.',
      },
      {
        h: 'Funktionsrecht prüfen',
        p: 'Tarifgrenzen und Funktionsflags. Deshalb kann eine Funktion verschwinden, sobald ein Tarif wechselt, ohne dass etwas gelöscht wurde.',
      },
      {
        h: 'Verarbeiten',
        p: 'Die Eingrenzung auf die Instanz steckt bereits in der Abfrage. Eine Datensatz-ID eines anderen Mandanten liefert **404, nicht 403**, sodass ihre Existenz nicht einmal abfragbar ist.',
      },
      {
        h: 'Audit-Eintrag schreiben',
        p: 'In die eigene Kette der Instanz gehasht und erfasst, *wer* gehandelt hat — nicht nur, was der Eintrag behauptet.',
      },
    ],
  },

  tenancy: {
    eyebrow: 'Referenz',
    h2: 'In welcher Instanz bin ich?',
    note: 'In einer Multi-Mandanten-Installation wählt der Server die erste auflösbare Instanz aus dieser Liste. Wenn Sie in mehreren Instanzen angemeldet sind, entscheidet diese Reihenfolge, was Sie sehen.',
    chain: [
      {
        h: 'Request-Header `X-Org-Slug`',
        p: 'Was der Instanzumschalter in der Web-App setzt. Der Client merkt sich die Wahl, sodass ein Neuladen oder ein zweiter Tab in dieselbe Instanz zurückführt.',
      },
      { h: 'Host-Subdomain', p: 'Für mandantenspezifische Hostnamen.' },
      {
        h: 'Die an die Sitzung gebundene Instanz',
        p: 'Im JWT mitgeführt, sodass eine Sitzung nicht durch einen geänderten Header umgeleitet werden kann.',
      },
      { h: 'Ihre primäre Mitgliedschaft', p: 'Die erste Instanz, zu der Sie gehören.' },
      { h: 'Die Standardinstanz', p: 'Der letzte Rückfall.' },
    ],
    noteTitle: 'Ein Konto, mehrere Instanzen',
    noteBody:
      'Identität ist global, Mitgliedschaft gilt pro Instanz. Sie können in drei Kunden Administrator und in einem vierten Betrachter sein; Verzeichnis, Audit-Kette und Kontingent sind vollständig getrennt.',
  },

  troubleshooting: {
    eyebrow: 'Referenz',
    h2: 'Fehlersuche',
    note: 'Beginnen Sie hier bei allem, was sich wie „die App ist kaputt, aber die Seite sieht gut aus“ anfühlt. Der erste Fall ist mit Abstand die häufigste Ursache.',

    bigTitle: '„NetworkError when attempting to fetch resource“ bei der Anmeldung',
    bigBody:
      'Die Seite rendert korrekt, das Formular lässt sich ausfüllen, aber jede Übermittlung scheitert auf Netzwerkebene. Der Fehler wird vom Browser ausgelöst, bevor die Anfrage den Server erreicht.',
    bigBody2:
      'Die Ursache ist fast immer **ein veralteter Service Worker, der eine zwischengespeicherte Kopie der App ausliefert**, während die API nicht erreichbar ist. Die Web-App installiert einen PWA-Service-Worker, der die Hülle vorab speichert und bei Navigationen auf `index.html` zurückfällt. Genau das lässt die App sofort öffnen und offline arbeiten — es bedeutet aber auch, dass die Oberfläche völlig gesund aussehen kann, wenn der Server schlicht nicht läuft. Lesen Sie den Rest dieses Abschnitts als Diagnose, nicht als Vermutung.',

    diag: [
      {
        h: 'Läuft die API überhaupt?',
        p: 'Diese Prüfung klärt die meisten Fälle. Eine Seite, die ohne laufenden Server lädt, ist der Service Worker bei der Arbeit — kein Beleg dafür, dass der Server läuft.',
        code: [
          '# erwartet wird eine kleine JSON-Antwort, nicht "connection refused"',
          'curl -s http://localhost:8787/api/health',
          '',
          '# falls der Prozess nicht läuft:',
          'bun run dev          # API :8787 + Vite :5173',
          'bun run start        # ein Prozess, API + gebaute SPA',
        ],
        p2: 'Wenn das `Connection refused` liefert, haben Sie die Antwort: Server starten, der Fehler verschwindet. Ein Leeren des Caches ist dann nicht nötig.',
      },
      {
        h: 'Kam die Seite aus dem Cache?',
        p: 'Öffnen Sie die Entwicklerwerkzeuge und sehen Sie in das Panel **Netzwerk**. Steht in der Spalte *Source* des Dokuments `(ServiceWorker)`, oder lief die Anfrage bei ausgeschaltetem Server durch, ist die gezeigte Hülle zwischengespeichert und kann von vor Ihrem letzten Build stammen.',
      },
      {
        h: 'Veralteten Client-Zustand löschen',
        p: 'Erst tun, nachdem der Server läuft. Das entfernt die zwischengespeicherte Hülle, die zwischengespeicherten API-Lesevorgänge und die alte Worker-Registrierung.',
        code: [
          '# Firefox',
          'about:debugging#/runtime',
          '  → This Firefox → Inspect → "Enable Service Workers" abwählen',
          'danach Strg+Umschalt+R',
          '',
          '# Chrome / Edge',
          'DevTools → Application → Service Workers → Unregister',
          'DevTools → Application → Storage → Clear site data',
        ],
        p2: 'Für eine einmalige Prüfung ohne Löschen setzen Sie im Panel Application unter Service Workers *Bypass for network* und laden Sie anschließend mit Umgehung des Caches neu.',
      },
      {
        h: 'Beachten Sie den Geltungsbereich',
        p: 'Service-Worker-Registrierungen gelten pro Origin, also haben `localhost:8787` und `localhost:5173` getrennte Caches, und ein Wechsel zwischen Dev-Server und gebauter App trägt keinen veralteten Worker mit. Wenn ein Problem nur auf einem Port auftritt, liegt es daran.',
      },
    ],

    whyTitle: 'Warum der Offline-Cache überhaupt existiert',
    whyBody:
      'API-Lesezugriffe nutzen `NetworkFirst` mit drei Sekunden Timeout, damit die App auf schwacher Verbindung sofort öffnet und bei guter Verbindung dennoch aktualisiert. Das ist ein bewusster Kompromiss für Feldgeräte in Maschinenhallen und Kellern — und zugleich der Grund, warum ein veralteter Client einen ausgefallenen Server so überzeugend überleben kann.',

    othersTitle: 'Weitere Symptome',
    others: [
      {
        title: '`403 mfa_required`',
        body: 'Die Instanz verlangt einen zweiten Faktor. Die Sitzung ist absichtlich eingeschränkt, bis die Benutzerin `POST /api/mfa/challenge` mit einem TOTP- oder Wiederherstellungscode durchläuft.',
      },
      {
        title: '`404` für einen existierenden Datensatz',
        body: 'Sie sind in der falschen Instanz. Öffnen Sie den Instanzumschalter. Das ist gewollte Trennung, kein Fehler — IDs aus einer anderen Instanz liefern genau deshalb 404.',
      },
      {
        title: 'Eine Funktion ist nach einem Upgrade verschwunden',
        body: 'Funktionsrechte. Tarif oder Funktionsflags der Instanz decken sie nicht mehr ab, und ein Downgrade greift ab der nächsten Anfrage. Prüfen Sie `/api/organizations/current/usage`.',
      },
      {
        title: 'Ein Webhook lässt sich nicht speichern',
        body: 'Ziele werden in jeder Umgebung abgelehnt, wenn sie auf eine private oder Loopback-Adresse auflösen, einschließlich Cloud-Metadaten-IPs und IPv4-abgebildeter IPv6-Formen. Setzen Sie während der Entwicklung `ALLOW_PRIVATE_WEBHOOKS=1`.',
      },
      {
        title: 'Die Audit-Kette meldet einen Bruch',
        body: 'Die Verifikation nennt die exakte Sequenznummer der ersten Abweichung. Die Reparatur ist ein ausdrückliches Neuverankern, das selbst einen Audit-Eintrag schreibt — niemals ein stilles Überschreiben.',
      },
      {
        title: 'SCIM liefert 401 oder 403',
        body: 'Cookie-Sitzungen werden bewusst abgelehnt. Verwenden Sie ein Bearer-Token eines Servicekontos, prüfen Sie das Funktionsrecht `scim` und gewähren Sie `scim:read` beziehungsweise `scim:provision` — Verzeichnis lesen und Benutzer provisionieren sind bewusst getrennt.',
      },
    ],
  },

  rolesMatrix: {
    eyebrow: 'Referenz',
    h2: 'Rollen- und Berechtigungsmatrix',
    note: 'Der Katalog mit 34 Einträgen, gruppiert. Eine benutzerdefinierte Rolle ist eine beliebige Teilmenge dieser Zeichenketten und besteht dieselben Prüfungen wie eine Vorlage.',
    columns: ['Berechtigung', 'Betrachter', 'Prüfer', 'Manager', 'Administrator'],
    groups: [
      {
        label: 'Instanz',
        perms: [
          { p: 'org:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'org:manage', v: 0, i: 0, m: 0, a: 1 },
          { p: 'org:billing', v: 0, i: 0, m: 0, a: 0 },
          { p: 'org:branding', v: 0, i: 0, m: 0, a: 1 },
        ],
      },
      {
        label: 'Personen',
        perms: [
          { p: 'member:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'member:invite', v: 0, i: 0, m: 0, a: 1 },
          { p: 'member:manage', v: 0, i: 0, m: 0, a: 1 },
          { p: 'member:remove', v: 0, i: 0, m: 0, a: 1 },
          { p: 'role:manage', v: 0, i: 0, m: 0, a: 1 },
        ],
      },
      {
        label: 'Flotte und Inhalte',
        perms: [
          { p: 'site:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'site:manage', v: 0, i: 0, m: 1, a: 1 },
          { p: 'template:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'template:manage', v: 0, i: 0, m: 1, a: 1 },
        ],
      },
      {
        label: 'Feldarbeit',
        perms: [
          { p: 'inspection:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'inspection:create', v: 0, i: 1, m: 1, a: 1 },
          { p: 'inspection:run', v: 0, i: 1, m: 1, a: 1 },
          { p: 'inspection:manage', v: 0, i: 0, m: 1, a: 1 },
          { p: 'inspection:export', v: 0, i: 1, m: 1, a: 1 },
          { p: 'schedule:manage', v: 0, i: 0, m: 1, a: 1 },
        ],
      },
      {
        label: 'Korrekturmaßnahmen',
        perms: [
          { p: 'issue:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'issue:create', v: 0, i: 1, m: 1, a: 1 },
          { p: 'issue:manage', v: 0, i: 0, m: 1, a: 1 },
          { p: 'issue:verify', v: 0, i: 0, m: 1, a: 1 },
        ],
      },
      {
        label: 'Governance',
        perms: [
          { p: 'audit:read', v: 0, i: 0, m: 1, a: 1 },
          { p: 'audit:export', v: 0, i: 0, m: 1, a: 1 },
          { p: 'report:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'report:export', v: 0, i: 0, m: 1, a: 1 },
        ],
      },
      {
        label: 'Integrationen und Maschinenidentität',
        perms: [
          { p: 'apikey:read', v: 0, i: 0, m: 1, a: 1 },
          { p: 'webhook:manage', v: 0, i: 0, m: 0, a: 1 },
          { p: 'apitoken:manage', v: 0, i: 0, m: 0, a: 1 },
          { p: 'sso:manage', v: 0, i: 0, m: 0, a: 1 },
        ],
      },
      {
        label: 'Verzeichnissynchronisierung und Control Plane — keine Vorlage gewährt diese',
        perms: [
          { p: 'scim:read', v: 0, i: 0, m: 0, a: 0 },
          { p: 'scim:provision', v: 0, i: 0, m: 0, a: 0 },
          { p: 'platform:manage', v: 0, i: 0, m: 0, a: 0 },
        ],
      },
    ],
  },

  config: {
    eyebrow: 'Referenz',
    h2: 'Konfiguration',
    note: 'Jede Variable ist optional und hat einen funktionierenden Standardwert. Die vier unten markierten hören auf optional zu sein, sobald die Plattform für andere als Sie erreichbar ist.',
    rows: [
      { v: 'JWT_SECRET', d: 'dev placeholder', n: '**In Produktion erforderlich.** Der Start meldet, ob es noch der Platzhalter ist.' },
      { v: 'ENCRYPTION_KEY', d: 'dev placeholder', n: '**In Produktion erforderlich.** Verschlüsselt OIDC-Client-Secrets, TOTP-Seeds und Webhook-Signaturgeheimnisse im Ruhezustand.' },
      { v: 'NODE_ENV', d: 'development', n: '**Auf production setzen**, um die CSP zu aktivieren — der Vite-Dev-Server braucht Inline-Skripte.' },
      { v: 'PUBLIC_ORIGIN', d: '—', n: '**Für OIDC erforderlich.** Die OAuth-`redirect_uri` muss exakt einem registrierten Wert entsprechen.' },
      { v: 'PORT', d: '8787', n: 'API und im Ein-Prozess-Modus die gebaute SPA.' },
      { v: 'DATABASE_PATH', d: 'server/data/safeguard.db', n: 'Nur SQLite. WAL-Modus.' },
      { v: 'DB_DRIVER', d: 'sqlite', n: '`sqlite` oder `postgres`.' },
      { v: 'POSTGRES_URL', d: '—', n: 'Erforderlich bei `DB_DRIVER=postgres`.' },
      { v: 'POSTGRES_POOL_MAX', d: '10', n: 'Poolgröße pro API-Prozess.' },
      { v: 'POSTGRES_READ_REPLICA_URL', d: '—', n: 'Optional; Leseverkehr wird dorthin geleitet, wenn gesetzt.' },
      { v: 'REDIS_URL', d: '—', n: 'Setzen, um Live-Events und Rate-Limits zwischen Knoten zu teilen. Nie erforderlich.' },
      { v: 'ACCESS_TTL / REFRESH_TTL', d: '1800 / 2592000', n: 'Sekunden. Zugriff 30 Minuten, Refresh 30 Tage.' },
      { v: 'TRUST_PROXY', d: '0', n: '`1` nur hinter einem echten Reverse Proxy — dann vertraut das Rate-Limit weitergeleiteten IPs.' },
      { v: 'CORS_ORIGINS', d: 'localhost:5173, …', n: 'Nur nötig, wenn die API auf einem anderen Origin als die App liegt.' },
      { v: 'ALLOW_PRIVATE_WEBHOOKS', d: '0', n: '`1` erlaubt einem Webhook in der Entwicklung eine private Adresse.' },
      { v: 'MAX_UPLOAD_BYTES', d: '12582912', n: '12 MiB.' },
      { v: 'SMTP_URL / SMTP_TOKEN', d: '—', n: 'Ausgehende E-Mail. Leer bedeutet nur Protokollvorschau.' },
    ],
  },

  scripts: {
    eyebrow: 'Referenz',
    h2: 'Skripte und Verifikation',
    note: 'Aus dem Wurzelverzeichnis des Repositories ausführen. Jede Prüfung endet beim ersten fehlgeschlagenen Assert mit einem Exit-Code ungleich null und lässt sich daher direkt in CI hängen.',
    everydayTitle: 'Im Alltag',
    everyday: [
      '`bun install` — installiert beide Workspaces',
      '`bun run setup` — erzeugt SQL, migriert, seedet',
      '`bun run dev` — API :8787 + Vite :5173',
      '`bun run build && bun run start` — ein Prozess',
      '`bun run worker` — Hintergrundprozess für Jobs',
      '`bun run db:reset` — löschen, migrieren, seeden',
    ],
    verifyTitle: 'Prüfsuite',
    verify: [
      '`bun run smoke` — 126 End-to-End-Assertions',
      '`bun run db:matrix` — dieselbe Suite auf SQLite *und* PostgreSQL',
      '`bun run check:url-guard` — SSRF-Klassifikation',
      '`bun run check:audit-chain` — Manipulationsnachweis',
      '`bun run check:i18n` — jeder Schlüssel in allen fünf Sprachen',
      '`bun run typecheck` — beide Pakete',
    ],
    noteTitle: 'Für die Aussage über mehrere Engines zählt `db:matrix`',
    noteBody:
      'Sie kürzt, migriert, seedet, startet eine frische API und führt dieselbe Suite einmal je Engine aus. Eine Route, die auf SQLite funktioniert, sich auf PostgreSQL aber danebenbenimmt — ein falscher Value-Mapper, eine dialektspezifische Abfrage, ein `bigint`, der als String zurückkam — fällt dort durch und nicht erst in Produktion. Die Redis- und Skalierungsprüfungen benötigen gesetztes `REDIS_URL`.',
  },

  footer: {
    left: '**OpenSafety** — MIT-Lizenz. Selbst betreiben, forken.',
    right: 'Erzeugt aus dem Arbeitsbaum vom 1. Oktober 2026.',
  },
}