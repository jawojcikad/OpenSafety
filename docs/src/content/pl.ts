/**
 * Polish translation of the OpenSafety operations guide.
 *
 * Identifiers stay verbatim — permission names, environment variables, CLI
 * commands and library names are things the reader types or greps, so
 * translating them would make the documentation wrong rather than helpful.
 */

import type { LocaleDoc } from './en'

export const pl: LocaleDoc = {
  meta: {
    title: 'OpenSafety — Przewodnik operacyjny',
    description:
      'Dokumentacja dla każdego poziomu OpenSafety: inspektor terenowy, przełożony, administrator instancji, operator platformy i operator systemu.',
  },

  brand: {
    name: 'OpenSafety',
    sub: 'Przewodnik operacyjny',
  },

  langSwitcherLabel: 'Język',

  nav: {
    groups: [
      {
        label: 'Start',
        items: [
          { href: '#overview', text: 'Przegląd' },
          { href: '#levels', text: 'Wybierz swój poziom' },
        ],
      },
      {
        label: 'Według roli',
        items: [
          { href: '#inspector', text: 'Inspektor', level: '1' },
          { href: '#supervisor', text: 'Przełożony', level: '2' },
          { href: '#admin', text: 'Administrator instancji', level: '3' },
          { href: '#platform', text: 'Operator platformy', level: '4' },
          { href: '#operator', text: 'Operator systemu', level: '5' },
        ],
      },
      {
        label: 'Referencja',
        items: [
          { href: '#request-path', text: 'Ścieżka żądania' },
          { href: '#tenancy', text: 'Wieloklientowość' },
          { href: '#troubleshooting', text: 'Rozwiązywanie problemów' },
          { href: '#roles-matrix', text: 'Role' },
          { href: '#config', text: 'Konfiguracja' },
          { href: '#scripts', text: 'Skrypty' },
        ],
      },
    ],
  },

  hero: {
    eyebrow: 'OpenSafety',
    h1: 'Jedna platforma, pięć poziomów odpowiedzialności.',
    lede: 'OpenSafety to platforma do zarządzania bezpieczeństwem, nastawiona na pracę w terenie: przeglądy, działania korygujące i raportowanie zgodności. Ten sam kod działa jako pojedyncza instalacja na jednym pliku SQLite albo jako chmura wieloklientowa, w której każdy klient otrzymuje odrębną, zamkniętą instancję.',
    lede2:
      'Ponieważ odbiorcą jest zarówno ręka w rękawicy trzymająca telefon, jak i inżynier platformy przywracający działanie floty, ten przewodnik jest podzielony według poziomów. Znajdź swój poziom poniżej i przeczytaj tylko jego — głębsze poziomy zakładają wszystkie poprzednie.',
    facts: [
      'Bun + Hono + Drizzle',
      'SQLite lub PostgreSQL',
      'PWA w React 19, działa offline',
      'English · Polski · Deutsch · Español · العربية',
    ],
    noteTitle: 'Zaczynasz od nowa?',
    noteBody:
      '`bun install && bun run setup && bun run dev`, następnie otwórz `http://localhost:5173`. Zaloguj się jako `anna@opensafety.dev` / `safety2026`. Dane początkowe tworzą 3 lokalizacje, 5 szablonów, ok. 110 przeglądów i ok. 220 działań korygujących, więc wszystkie wykresy i kolejki są już wypełnione.',
  },

  levels: {
    eyebrow: 'Wybierz swój poziom',
    h2: 'Gdzie się znasz?',
    note: 'Dostęp w OpenSafety jest przyznawany na podstawie **uprawnień**, a nie stanowiska pracy. Rola to po prostu nazwany zbiór uprawnień, a role niestandardowe to zwykłe zestawy uprawnień. Jeśli nie jesteś pewien, zacznij o jeden poziom niżej, niż Ci się wydaje potrzebne.',
    items: [
      {
        n: '1',
        title: 'Inspektor terenowy',
        desc: 'Przeprowadza przeglądy w terenie, odpowiada na pytania, fotografuje dowody i zgłasza działania korygujące. Działa offline. 11 uprawnień.',
      },
      {
        n: '2',
        title: 'Przełożony / kierownik',
        desc: 'Wszystko, co może inspektor, a dodatkowo weryfikacja zamkniętych działań, edycja szablonów, zarządzanie lokalizacjami i odczyt dziennika audytu. 21 uprawnień.',
      },
      {
        n: '3',
        title: 'Administrator instancji',
        desc: 'Odpowiada za jedną instancję klienta: listę osób, role niestandardowe, politykę MFA, połączenia SSO, tokeny API, webhooki i harmonogramy cykliczne. 30 uprawnień.',
      },
      {
        n: '4',
        title: 'Operator platformy',
        desc: 'Prowadzi wieloklientową chmurę: zakłada instancje, ustala plany i limity, włącza uprawnienia funkcji, usuwa dzierżawców i ponawia nieudane zadania.',
      },
      {
        n: '5',
        title: 'Operator systemu / programista',
        desc: 'Wdraża i utrzymuje platformę: silniki bazy danych, migracje, skalowanie z Redisem, procesy robocze, konfiguracja i zestaw testów.',
      },
    ],
  },

  inspector: {
    eyebrow: 'Poziom 1 · Inspektor terenowy',
    h2: 'Przeprowadź przegląd',
    note: 'Rola inspektora daje 11 uprawnień: odczyt lokalizacji, szablonów, przeglądów, zgłoszeń i raportów oraz możliwość przeprowadzenia przeglądu, jego wyeksportowania i zgłoszenia działania.',
    cards: [
      {
        title: 'Co możesz robić',
        body: 'Rozpocznij przegląd z szablonu, odpowiedz na pytania każdego typu, dołącz zdjęcia, prześlij do oceny, przeczytaj własny raport i zgłoś działania korygujące z wszystkiego, co nie spełniło wymogów.',
      },
      {
        title: 'Praca offline',
        body: 'Każda odpowiedź najpierw trafia do lokalnej kolejki, a dopiero potem jest synchronizowana. Jeśli urządzenie straci zasięg w trakcie przeglądu, możesz kontynuować — nic nie ginie, a ponowne wysłanie jest idempotentne.',
      },
    ],
    lifecycleTitle: 'Przebieg przeglądu',
    lifecycle: [
      {
        h: 'Zacznij od szablonu',
        p: 'Szablon jest **zamrażany na przeglądzie** jako niezmienna kopia. Późniejsza edycja szablonu nie może już zmienić żadnego historycznego raportu.',
      },
      {
        h: 'Odpowiadaj w trakcie',
        p: 'Osiem typów pytań: tak/nie, ocena 1–5, wybór, liczba, tekst, data, zdjęcie, podpis. Reguły: wymagane, nie dotyczy, krytyczne i wagowe — egzekwuje je sam mechanizm, a nie zwyczaj.',
      },
      {
        h: 'Zapisuj offline-first',
        p: 'Każda odpowiedź nosi czas z urządzenia. Serwer stosuje zasadę „ostatnia wygrywa”, a jeśli Twoja kopia jest nieaktualna, zwraca `conflict: true` wraz z wartością autorytatywną — Twoja praca nigdy nie jest po cichu nadpisywana.',
      },
      {
        h: 'Prześlij i oceń',
        p: 'Punktowana ocena wyznacza zgodność każdego pytania i oznacza każdą awarię krytyczną. Niespełnione punkty mogą automatycznie zgłosić działania korygujące z przypisaną osobą i terminem zależnym od wagi.',
      },
      {
        h: 'Przekaż dalej',
        p: 'Rozwiązane działanie trafia do przełożonego do **weryfikacji** — inspektor nie może zatwierdzić własnego usprawienia.',
      },
    ],
    noteTitle: 'Tworzenie przeglądu można bezpiecznie powtórzyć',
    noteBody:
      'Każdy przegląd nosi identyfikator `clientId` wygenerowany na urządzeniu. Jeśli połączenie przerwie się po naciśnięciu Start i naciśniesz ponownie, otrzymasz ten sam przegląd, a nie duplikat.',
  },

  supervisor: {
    eyebrow: 'Poziom 2 · Przełożony / kierownik',
    h2: 'Odpowiadaj za wynik, nie tylko za dane',
    note: 'Rola kierownika dodaje do inspektora 10 uprawnień: zarządzanie lokalizacjami i szablonami, zarządzanie działaniami oraz ich **weryfikacją**, odczyt i eksport audytu, eksport raportów, harmonogramy cykliczne oraz odczyt kluczy API.',
    verifyTitle: 'Weryfikacja to najważniejsza kontrola',
    verifyBody:
      'Działanie przechodzi przez `open → in progress → blocked → resolved → verified → closed`. Każdy może oznaczyć działanie jako rozwiązane, ale **zweryfikować** je może tylko kierownik — niezależne potwierdzenie, że naprawa faktycznie się udała. Bez tego cała pętla działań korygujących jest pozorowaniem.',
    moreTitle: 'Co prowadzą też kierownicy',
    cards: [
      {
        title: 'Szablony i lokalizacje',
        body: 'Buduj i wersjonuj listy kontrolne, ustawiaj wagi i punkty krytyczne, duplikuj sprawdzony szablon, archiwizuj stare i drukuj etykiety QR do naklejania na sprzęt i miejsca.',
      },
      {
        title: 'Analityka',
        body: 'Trend zgodności w czasie, porównanie lokalizacji, rozkład według wagi, śledzenie zaległości i aktywność na żywo aktualizowana przez SSE w miarę postępu pracy.',
      },
      {
        title: 'Przeglądy cykliczne',
        body: 'Definiuj harmonogramy RRULE (`FREQ`, `BYDAY`, `INTERVAL`, `MONTHLY`). Proces roboczy materializuje je w rzeczywiste przeglądy o właściwej porze.',
      },
      {
        title: 'Audyt i eksport',
        body: 'Czytaj niepodrabialny zapis, eksportuj przeglądy i działania do CSV oraz zweryfikuj łańcuch skrótów, dowodząc, że nic nie zostało przepisane za twoimi plecami.',
      },
    ],
    ladderTitle: 'Drabina ról',
    ladderNote:
      'Role są ściśle zagnieżdżone — każda to poprzednia plus więcej. Pasek pokazuje, ile spośród 34 uprawnień katalogu nadaje dany zestaw.',
    ladder: [
      { label: 'Obserwator', n: 7 },
      { label: 'Inspektor', n: 11 },
      { label: 'Kierownik', n: 21 },
      { label: 'Administrator', n: 30 },
    ],
    ladderFootnote:
      'Paski są skalowane do 30 uprawnień administratora. Cztery pozycje katalogu — `org:billing`, `scim:read`, `scim:provision`, `platform:manage` — nie należą do żadnego zestawu, więc są dostępne wyłącznie przez rolę niestandardową lub administratora platformy.',
  },

  admin: {
    eyebrow: 'Poziom 3 · Administrator instancji',
    h2: 'Prowadź instancję jednego klienta',
    note: 'Instancja to zamknięty świat jednego klienta: własni użytkownicy, lokalizacje, szablony, przeglądy, łańcuch audytu, limity i identyfikacja wizualna. Administratorzy dokładają 9 uprawnień dotyczących ludzi, integracji i ustawień instancji.',
    cards: [
      {
        title: 'Ludzie i role',
        body: 'Zapraszaj i usuwaj członków, zmieniaj role i twórz role niestandardowe jako dowolne zestawy uprawnień. Ostatniego aktywnego administratora nie można zdegradować ani usunąć — to zabezpieczenie uniemożliwia zablokowanie się klienta we własnej administracji.',
      },
      {
        title: 'Uwierzytelnianie wieloskładnikowe',
        body: 'Rejestracja TOTP wymaga potwierdzenia działającego kodu, zanim czynnik zostanie włączony, a następnie wydaje osiem jednorazowych kodów odzyskiwania. Włącz `mfaRequired`, aby wymusić drugi czynnik u wszystkich.',
      },
      {
        title: 'SSO / OIDC',
        body: 'Pełny dostawca usług: wykrywanie, PKCE S256, state i nonce, weryfikacja tokenu ID względem JWKS, opcjonalne provisionowanie just-in-time oraz automatyczne przypisywanie na podstawie domeny. Zapisanie połączenia wykonuje rzeczywiste wykrywanie, więc literówka w adresie issuer natychmiast zwraca błąd.',
      },
      {
        title: 'Tokeny API',
        body: 'Wydawaj tokeny `os_pat_…` z określonymi zakresami i terminem ważności. Sekret pokazywany jest dokładnie raz; lista zawiera tylko prefiks. Odnawiaj i unieważniaj bez przestoju.',
      },
      {
        title: 'Webhooki',
        body: 'Podpisane dostarczenia z nagłówkiem `X-OpenSafety-Signature` HMAC-SHA256, oknem powtórzeń, wykładniczym odrzutem, dziennikiem dostarczeń i ręcznym ponowieniem. Adresy są sprawdzane pod kątem SSRF przy rejestracji *i* przy dostarczeniu.',
      },
      {
        title: 'Audyt i eksport GDPR',
        body: 'Zweryfikuj łańcuch skrótów i odczytaj dokładny numer sekwencji pierwszego przerwania. Wyeksportuj podpisaną, czytelną maszynowo kopję wszystkiego, co instancja przechowuje.',
      },
    ],
    noteTitle: 'Wymuszaj MFA w prawidłowy sposób',
    noteBody:
      'Przy włączonym `mfaRequired` serwer wydaje **ograniczoną** sesję: token dostępu zawiera `mfa: false`, a każda trasa poza przepływem MFA odpowiada `403 mfa_required`. Użytkownik rozwiązuje to przez `POST /api/mfa/challenge` kodem TOTP lub kodem odzyskiwania, co awansuje sesję. Użytkownicy SSO dostają taką samą ograniczoną sesję — dostawca tożsamości potwierdza tylko pierwszy czynnik.',
  },

  platform: {
    eyebrow: 'Poziom 4 · Operator platformy',
    h2: 'Prowadź flotę',
    note: 'Istotne tylko we wdrożeniu wieloklientowym. Operatorzy platformy są oznaczeni flagą `users.isPlatformAdmin` i działają przez `/api/platform`, celowo wyprowadzone poza granice każdej instancji.',
    cards: [
      {
        title: 'Zakładaj instancje',
        body: 'Twórz instancję z własnym slugiem, planem, limitem, flagami funkcji, identyfikacją wizualną, domyślnym językiem i regionem danych. Modelowane są trzy tryby izolacji: `shared` na poziomie wierszy, dedykowany schemat PostgreSQL oraz dedykowana baza `database`.',
      },
      {
        title: 'Plany, limity i uprawnienia',
        body: 'Limity wg planu: liczba stanowisk, lokalizacji, przeglądów miesięcznie, przestrzeni, webhooków i wywołań API, plus flagi funkcji dla SSO, SCIM, obowiązkowego MFA, zatwierdzeń, white labeli, rezydencji danych i dostępu API. Obniżenie planu działa od następnego żądania.',
      },
      {
        title: 'Cykl życia',
        body: 'Wstrzymaj instancję, aby ją zamrozić, zamknij, aby zakończyć relację, albo zaplanuj usuwanie. Usuwanie jest asynchroniczne i można je anulować, dopóki nie przejmie go proces roboczy.',
      },
      {
        title: 'Zadania',
        body: 'Każda jednostka w tle — eksport, dostarczenie webhooka, materializacja harmonogramu, sprzątanie retencji, usuwanie instancji — jest wierszem w kolejce z atomowym przejmowaniem. Zbadaj kolejkę i ponów nieudane zadanie z konsoli.',
      },
    ],
    noteTitle: 'Wstrzymana instancja to nie usunięta instancja',
    noteBody:
      'Wstrzymana lub usuwana instancja odrzuca każde żądanie poza ruchem płaszczyzny sterowania. Użytkownicy zachowują dane i łańcuch audytu; o tym, kiedy dane faktycznie znikną, decyduje operator.',
  },

  operator: {
    eyebrow: 'Poziom 5 · Operator systemu / programista',
    h2: 'Wdróż, skaluj, weryfikuj',
    note: 'Łącznie dziesięć zależności czasu działania — cztery po stronie serwera, sześć po stronie klienta. Klient Redis napisano ręcznie na protokole RESP2, więc wspólna pub/sub i limity w skali floty nie kosztują żadnego pakietu.',
    shapesTitle: 'Trzy kształty wdrożenia',
    cards: [
      {
        title: 'Jeden proces',
        body: '`bun run build && bun run start`. Bun serwuje API i zbudowaną aplikację na jednym porcie. SQLite w trybie WAL, proces roboczy w tym samym procesie. To wariant domyślny, bez usług zewnętrznych.',
      },
      {
        title: 'Chmura PostgreSQL',
        body: '`DB_DRIVER=postgres POSTGRES_URL=… bun run db:migrate:pg`. Pula z przejmowaniem zadań przez `SKIP LOCKED`, natywne typy wyliczeniowe, `jsonb`, indeksy złożone dostrojone do list z zakresem instancji i opcjonalna replika do odczytu.',
      },
      {
        title: 'Flota',
        body: 'Ustaw `REDIS_URL` i uruchom dowolną liczbę procesów API oraz osobny `bun run worker`. Zdarzenia na żywo i limity stają się flotowe zamiast procesowe.',
      },
    ],
    noteTitle: 'Redis nigdy nie jest na ścieżce krytycznej',
    noteBody:
      'Gdy Redis jest nieosiągalny, API nadal obsługuje żądania, używając lokalnego rozsyłania i lokalnych limitów, a `/api/ready` zgłasza magistralę zdarzeń jako nieosiągalną, zamiast udawać, że wszystko jest w porządku. Zdegradowane, a nie niedostępne.',
    checklistTitle: 'Zanim wystawisz to w sieci',
    checklist: [
      '`JWT_SECRET` — przy starcie zgłasza, czy to wciąż zastępcza wartość deweloperska.',
      '`ENCRYPTION_KEY` — szyfruje w spoczynku sekret klienta OIDC, ziarna TOTP i sekrety podpisu webhooków.',
      '`NODE_ENV=production` — włącza CSP, którego serwer deweloperski Vite nie toleruje.',
      '`PUBLIC_ORIGIN` — dodatkowo wymagany dla OIDC. `redirect_uri` OAuth musi dokładnie odpowiadać zarejestrowanej wartości, więc jest konfigurowany, a nie wyprowadzany z nagłówka `Host` żądania.',
      '`TRUST_PROXY=1` — tylko za prawdziwym reverse proxy. Sprawia, że ogranicznik zapytań czyta adresy z nagłówków zamiast z gniazda.',
    ],
  },

  requestPath: {
    eyebrow: 'Referencja',
    h2: 'Co dzieje się z żądaniem',
    note: 'Każde wywołanie `/api` przechodzi przez te sześć etapów po kolei. Większość mylących zachowań — niespodziewany 404, 403 wyglądające na niepowiązane z kliknięciem — wyjaśnia któryś z nich.',
    stages: [
      {
        h: 'Rozwiąż instancję',
        p: 'Żądanie jest wiązane z dokładnie jednym klientem. Wstrzymane i usuwane instancje odrzucają wszystko poza ruchem płaszczyzny sterowania.',
      },
      {
        h: 'Uwierzytelnij',
        p: 'Sesja w ciasteczku, token API `Authorization: Bearer` albo token konta serwisowego SCIM. Token nigdy nie dostaje większej władzy niż własne zakresy i przestaje działać, gdy jego właściciel opuści instancję.',
      },
      {
        h: 'Autoryzuj',
        p: 'Strażnik uprawnień — nie porównanie nazwy roli. Role niestandardowe przechodzą dokładnie te same strażniki.',
      },
      {
        h: 'Sprawdź uprawnienia funkcji',
        p: 'Limity planu i flagi funkcji. Dlatego funkcja może zniknąć w momencie zmiany planu, mimo że nic nie zostało usunięte.',
      },
      {
        h: 'Obsłuż',
        p: 'Zakres instancji narzucony jest już w zapytaniu. Id rekordu należącego do innego dzierżawcy zwraca **404, nie 403**, więc nie da się nawet zbadać jego istnienia.',
      },
      {
        h: 'Zapisz wpis audytowy',
        p: 'Dopisany do łańcucha samej instancji, obejmujący *kto* wykonał czynność, a nie tylko to, co o niej napisano.',
      },
    ],
  },

  tenancy: {
    eyebrow: 'Referencja',
    h2: 'W której jestem instancji?',
    note: 'We wdrożeniu wieloklientowym serwer wybiera instancję z pierwszej pozycji, którą da się rozstrzygnąć. Jeśli zalogowano Cię do kilku instancji, ta kolejność decyduje, co widzisz.',
    chain: [
      {
        h: 'Nagłówek żądania `X-Org-Slug`',
        p: 'To ustawia przełącznik instancji w aplikacji. Klient pamięta wybór, więc odświeżenie albo druga karta wracają do tej samej instancji.',
      },
      { h: 'Poddomena hosta', p: 'Dla nazw hostów dedykowanych klientom.' },
      {
        h: 'Instancja przypisana do sesji',
        p: 'Przenoszona wewnątrz JWT, więc sesji nie da się przekierować zmianą nagłówka.',
      },
      { h: 'Twoje główne członkostwo', p: 'Pierwsza instancja, do której należysz.' },
      { h: 'Instancja domyślna', p: 'Ostateczne odstępstwo.' },
    ],
    noteTitle: 'Jedno konto, kilka instancji',
    noteBody:
      'Tożsamość jest globalna, członkostwo jest per instancja. Możesz być administratorem u trzech klientów i obserwatorem u czwartego, a każda lista osób, łańcuch audytu i limit są całkowicie odseparowane.',
  },

  troubleshooting: {
    eyebrow: 'Referencja',
    h2: 'Rozwiązywanie problemów',
    note: 'Zacznij tutaj przy wszystkim, co wygląda na „aplikacja się zepsuła, choć strona wygląda dobrze”. Pierwszy wpis jest zdecydowanie najczęstszą przyczyną.',

    bigTitle: '„NetworkError when attempting to fetch resource” przy logowaniu',
    bigBody:
      'Strona renderuje się poprawnie, formularz się wypełnia, ale każde wysłanie kończy się błędem na warstwie sieciowej. Błąd zgłasza przeglądarka, zanim żądanie dotrze do serwera.',
    bigBody2:
      'Przyczyną jest niemal zawsze **nieaktualny service worker serwujący zapisaną kopię aplikacji**, gdy API jest nieosiągalne. Aplikacja webowa instaluje service worker PWA, który wstępnie zapisuje powłokę i przy nawigacji zastępuje ją plikiem `index.html`. To dzięki temu aplikacja otwiera się natychmiast i działa offline — ale oznacza też, że interfejs może wyglądać na w pełni sprawny, gdy serwera po prostu nie ma. Resztę tej sekcji traktuj jako diagnostykę, a nie jako domysł.',

    diag: [
      {
        h: 'Czy API na pewno działa?',
        p: 'To sprawdzenie rozwiązuje większość przypadków. Strona, która wczytuje się przy nieuruchomionym serwerze, to robota service workera, a nie dowód, że serwer działa.',
        code: [
          '# oczekiwany mały obiekt JSON, a nie "connection refused"',
          'curl -s http://localhost:8787/api/health',
          '',
          '# jeśli proces nie jest uruchomiony:',
          'bun run dev          # API :8787 + Vite :5173',
          'bun run start        # jeden proces, API + zbudowana aplikacja',
        ],
        p2: 'Jeśli dostaniesz `Connection refused`, to jest odpowiedź — uruchom serwer, a błąd zniknie. Nie trzeba przy tym czyścić pamięci podręcznej.',
      },
      {
        h: 'Czy strona pochodziła z pamięci podręcznej?',
        p: 'Otwórz narzędzia deweloperskie przeglądarki i zajrzyj do panelu **Network**. Jeśli kolumna *Source* dokumentu mówi `(ServiceWorker)` albo żądanie zakończyło się przy wyłączonym serwerze, oglądasz zapisaną powłokę, która może pochodzić sprzed ostatniej kompilacji.',
      },
      {
        h: 'Wyczyść nieaktualny stan klienta',
        p: 'Rób to dopiero po potwierdzeniu, że serwer działa. Usuwa to zapisaną powłokę, zapisane odczyty API i starą rejestrację workera.',
        code: [
          '# Firefox',
          'about:debugging#/runtime',
          '  → This Firefox → Inspect → odznacz "Enable Service Workers"',
          'następnie Ctrl+Shift+R',
          '',
          '# Chrome / Edge',
          'DevTools → Application → Service Workers → Unregister',
          'DevTools → Application → Storage → Clear site data',
        ],
        p2: 'Dla jednorazowego sprawdzenia bez czyszczenia zaznacz *Bypass for network* w panelu Application, w sekcji Service Workers, a potem przeładuj z pominięciem pamięci podręcznej.',
      },
      {
        h: 'Pamiętaj o zakresie',
        p: 'Rejestracje service workera są związane z pochodzeniem, więc `localhost:8787` i `localhost:5173` trzymają osobne pamięci podręczne, a przejście między serwerem deweloperskim a zbudowaną aplikacją nie przenosi starego workera. Jeśli problem pojawia się tylko na jednym porcie, oto dlaczego.',
      },
    ],

    whyTitle: 'Dlaczego ta pamięć podręczna w ogóle istnieje',
    whyBody:
      'Odczyty API używają `NetworkFirst` z trzysekundowym limitem, więc aplikacja otwiera się natychmiast na słabym połączeniu i odświeża się, gdy jest lepsze. To świadomy kompromis dla urządzeń pracujących w halach maszyn i piwnicach — ale też powód, dla którego nieaktualny klient potrafi przekonująco przetrwać martwy serwer.',

    othersTitle: 'Inne objawy',
    others: [
      {
        title: '`403 mfa_required`',
        body: 'Instancja wymaga drugiego czynnika. Sesja jest celowo ograniczona, dopóki użytkownik nie przejdzie przez `POST /api/mfa/challenge` kodem TOTP lub kodem odzyskiwania.',
      },
      {
        title: '`404` dla rekordu, który istnieje',
        body: 'Jesteś w niewłaściwej instancji. Otwórz przełącznik instancji. To celowa izolacja, nie błąd — identyfikatory z innej instancji zwracają 404 właśnie po to, by nie dało się ich zbadać.',
      },
      {
        title: 'Funkcja zniknęła po aktualizacji',
        body: 'Uprawnienia funkcji. Plan lub flagi funkcji tej instancji już jej nie obejmują, a obniżenie działa od następnego żądania. Sprawdź `/api/organizations/current/usage`.',
      },
      {
        title: 'Webhook nie chce się zapisać',
        body: 'Adresy są odrzucane w każdym środowisku, gdy rozwiązują się na adres prywatny lub pętli zwrotnej, w tym na adresy metadanych chmury i postacie IPv4-zmapowane w IPv6. Podczas pracy z lokalnym odbiornikiem ustaw `ALLOW_PRIVATE_WEBHOOKS=1`.',
      },
      {
        title: 'Łańcuch audytu zgłasza przerwanie',
        body: 'Weryfikacja zwraca dokładny numer sekwencji pierwszej rozbieżności. Naprawa to jawne zakotwiczenie, które samo zapisuje wpis audytowy — nigdy po cichu.',
      },
      {
        title: 'SCIM zwraca 401 lub 403',
        body: 'Z definicji odrzuca sesje w ciasteczkach. Użyj tokenu Bearer konta serwisowego, sprawdź uprawnienie `scim` i nadaj `scim:read` lub `scim:provision` — odczyt listy osób i provisionowanie użytkowników są celowo oddzielone.',
      },
    ],
  },

  rolesMatrix: {
    eyebrow: 'Referencja',
    h2: 'Macierz ról i uprawnień',
    note: 'Katalog 34 pozycji, pogrupowany. Rola niestandardowa to dowolny podzbiór tych ciągów i przechodzi te same strażniki co zestawy.',
    columns: ['Uprawnienie', 'Obserwator', 'Inspektor', 'Kierownik', 'Administrator'],
    groups: [
      {
        label: 'Instancja',
        perms: [
          { p: 'org:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'org:manage', v: 0, i: 0, m: 0, a: 1 },
          { p: 'org:billing', v: 0, i: 0, m: 0, a: 0 },
          { p: 'org:branding', v: 0, i: 0, m: 0, a: 1 },
        ],
      },
      {
        label: 'Ludzie',
        perms: [
          { p: 'member:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'member:invite', v: 0, i: 0, m: 0, a: 1 },
          { p: 'member:manage', v: 0, i: 0, m: 0, a: 1 },
          { p: 'member:remove', v: 0, i: 0, m: 0, a: 1 },
          { p: 'role:manage', v: 0, i: 0, m: 0, a: 1 },
        ],
      },
      {
        label: 'Flota i treści',
        perms: [
          { p: 'site:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'site:manage', v: 0, i: 0, m: 1, a: 1 },
          { p: 'template:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'template:manage', v: 0, i: 0, m: 1, a: 1 },
        ],
      },
      {
        label: 'Praca w terenie',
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
        label: 'Działania korygujące',
        perms: [
          { p: 'issue:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'issue:create', v: 0, i: 1, m: 1, a: 1 },
          { p: 'issue:manage', v: 0, i: 0, m: 1, a: 1 },
          { p: 'issue:verify', v: 0, i: 0, m: 1, a: 1 },
        ],
      },
      {
        label: 'Nadzór',
        perms: [
          { p: 'audit:read', v: 0, i: 0, m: 1, a: 1 },
          { p: 'audit:export', v: 0, i: 0, m: 1, a: 1 },
          { p: 'report:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'report:export', v: 0, i: 0, m: 1, a: 1 },
        ],
      },
      {
        label: 'Integracje i tożsamość maszynowa',
        perms: [
          { p: 'apikey:read', v: 0, i: 0, m: 1, a: 1 },
          { p: 'webhook:manage', v: 0, i: 0, m: 0, a: 1 },
          { p: 'apitoken:manage', v: 0, i: 0, m: 0, a: 1 },
          { p: 'sso:manage', v: 0, i: 0, m: 0, a: 1 },
        ],
      },
      {
        label: 'Synchronizacja katalogowa i płaszczyzna sterowania — żaden zestaw ich nie nadaje',
        perms: [
          { p: 'scim:read', v: 0, i: 0, m: 0, a: 0 },
          { p: 'scim:provision', v: 0, i: 0, m: 0, a: 0 },
          { p: 'platform:manage', v: 0, i: 0, m: 0, a: 0 },
        ],
      },
    ],
  },

  config: {
    eyebrow: 'Referencja',
    h2: 'Konfiguracja',
    note: 'Każda zmienna jest opcjonalna i ma działającą wartość domyślną. Cztery wskazane poniżej przestają być opcjonalne, gdy platforma staje się dostępna dla kogokolwiek poza tobą.',
    rows: [
      { v: 'JWT_SECRET', d: 'dev placeholder', n: '**Wymagane w produkcji.** Start zgłasza, czy to wciąż wartość zastępcza.' },
      { v: 'ENCRYPTION_KEY', d: 'dev placeholder', n: '**Wymagane w produkcji.** Szyfruje w spoczynku sekrety klientów OIDC, ziarna TOTP i sekrety podpisu webhooków.' },
      { v: 'NODE_ENV', d: 'development', n: '**Ustaw na production**, aby włączyć CSP — serwer deweloperski Vite potrzebuje skryptów inline.' },
      { v: 'PUBLIC_ORIGIN', d: '—', n: '**Wymagane dla OIDC.** `redirect_uri` OAuth musi dokładnie odpowiadać zarejestrowanej wartości.' },
      { v: 'PORT', d: '8787', n: 'API oraz, w trybie jednego procesu, zbudowana aplikacja.' },
      { v: 'DATABASE_PATH', d: 'server/data/safeguard.db', n: 'Tylko SQLite. Tryb WAL.' },
      { v: 'DB_DRIVER', d: 'sqlite', n: '`sqlite` albo `postgres`.' },
      { v: 'POSTGRES_URL', d: '—', n: 'Wymagane, gdy `DB_DRIVER=postgres`.' },
      { v: 'POSTGRES_POOL_MAX', d: '10', n: 'Rozmiar puli na proces API.' },
      { v: 'POSTGRES_READ_REPLICA_URL', d: '—', n: 'Opcjonalne; ruch tylko do odczytu trafia tam, gdy jest ustawione.' },
      { v: 'REDIS_URL', d: '—', n: 'Ustaw, aby współdzielić zdarzenia na żywo i limity między węzłami. Nigdy wymagane.' },
      { v: 'ACCESS_TTL / REFRESH_TTL', d: '1800 / 2592000', n: 'Sekundy. Dostęp 30 min, odświeżanie 30 dni.' },
      { v: 'TRUST_PROXY', d: '0', n: '`1` tylko za prawdziwym reverse proxy — wtedy ogranicznik ufa adresom z nagłówków.' },
      { v: 'CORS_ORIGINS', d: 'localhost:5173, …', n: 'Potrzebne tylko wtedy, gdy API jest w innym pochodzeniu niż aplikacja.' },
      { v: 'ALLOW_PRIVATE_WEBHOOKS', d: '0', n: '`1` pozwala webhookowi wskazać adres prywatny podczas pracy rozwojowej.' },
      { v: 'MAX_UPLOAD_BYTES', d: '12582912', n: '12 MiB.' },
      { v: 'SMTP_URL / SMTP_TOKEN', d: '—', n: 'Poczta wychodząca. Puste oznacza podgląd tylko w logu.' },
    ],
  },

  scripts: {
    eyebrow: 'Referencja',
    h2: 'Skrypty i weryfikacja',
    note: 'Uruchamiaj z katalogu głównego repozytorium. Każdy test kończy się kodem różnym od zera przy pierwszym nieudanym sprawdzeniu, więc można go bezpiecznie wpiąć w CI.',
    everydayTitle: 'Na co dzień',
    everyday: [
      '`bun install` — instaluje oba obszary robocze',
      '`bun run setup` — generuje SQL, migruje, wypełnia danymi',
      '`bun run dev` — API :8787 + Vite :5173',
      '`bun run build && bun run start` — jeden proces',
      '`bun run worker` — proces roboczy zadań',
      '`bun run db:reset` — usuń, zmigruj, wypełnij',
    ],
    verifyTitle: 'Zestaw testów',
    verify: [
      '`bun run smoke` — 126 asercji end-to-end',
      '`bun run db:matrix` — ten sam zestaw na SQLite *i* PostgreSQL',
      '`bun run check:url-guard` — klasyfikacja SSRF',
      '`bun run check:audit-chain` — dowody na manipulację',
      '`bun run check:i18n` — każdy klucz we wszystkich pięciu językach',
      '`bun run typecheck` — oba pakiety',
    ],
    noteTitle: 'To `db:matrix` jest najważniejsze przy twierdzeniu o wielu silnikach',
    noteBody:
      'Czyści tabele, migruje, wypełnia danymi, uruchamia świeże API i wykonuje identyczny zestaw raz na każdy silnik. Trasa działająca na SQLite, ale zachowująca się źle na PostgreSQL — zły mapper wartości, zapytanie specyficzne dla dialektu, `bigint`, który wrócił jako ciąg znaków — zawodzi tam, a nie w produkcji. Testy Redis i skalowania wymagają ustawionego `REDIS_URL`.',
  },

  footer: {
    left: '**OpenSafety** — licencja MIT. Uruchom samodzielnie, forkuj.',
    right: 'Wygenerowano na podstawie drzewa roboczego z 1 października 2026.',
  },
}