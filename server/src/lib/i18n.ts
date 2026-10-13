/**
 * Server-side localisation.
 *
 * The API's *data* is language-neutral (a template prompt is whatever the author
 * typed), but everything the server generates — audit summaries, CSV headers,
 * validation messages, email templates — has to speak the instance's language.
 *
 * Locales live in `lib/locales/*.ts` and are imported statically so the worker
 * and the API always agree on the key set.
 */
export const SUPPORTED_LOCALES = ['en', 'pl', 'de', 'es', 'ar'] as const
export type Locale = (typeof SUPPORTED_LOCALES)[number]

export const RTL_LOCALES: readonly string[] = ['ar', 'he', 'fa', 'ur']

export const DEFAULT_LOCALE: Locale = 'en'

export const LOCALE_NAMES: Record<Locale, string> = {
  en: 'English',
  pl: 'Polski',
  de: 'Deutsch',
  es: 'Español',
  ar: 'العربية',
}

export const LOCALE_FLAGS: Record<Locale, string> = {
  en: '🇬🇧',
  pl: '🇵🇱',
  de: '🇩🇪',
  es: '🇪🇸',
  ar: '🇸🇦',
}

export const isLocale = (value: unknown): value is Locale =>
  typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value)

export function resolveLocale(candidates: (string | null | undefined)[]): Locale {
  for (const candidate of candidates) {
    if (!candidate) continue
    const base = candidate.toLowerCase().split(/[-_]/)[0]!
    if (isLocale(base)) return base
  }
  return DEFAULT_LOCALE
}

export const directionOf = (locale: string): 'rtl' | 'ltr' =>
  RTL_LOCALES.includes(locale.toLowerCase().split(/[-_]/)[0] ?? '') ? 'rtl' : 'ltr'

/* ------------------------------------------------------------------ *
 * Dictionaries
 * ------------------------------------------------------------------ */

/**
 * The English dictionary is the source of truth. Every other locale is typed as
 * a complete replacement for it, so a key added to `en` and forgotten in `pl`
 * fails `tsc` instead of quietly showing English to a Polish user.
 */
const en = {
  'audit.inspection.submitted': 'submitted {code} — {compliance}% compliant',
  'audit.inspection.started': 'started {code} at {site}',
  'audit.inspection.failed_item': 'answered “{prompt}” — failed',
  'audit.issue.created': 'raised {code} ({severity}) — {title}',
  'audit.issue.resolved': 'moved {code} to resolved',
  'audit.issue.closed': 'verified and closed {code}',
  'audit.member.added': 'added {email} to the instance as {role}',
  'audit.org.updated': 'updated instance settings',
  'audit.export.requested': 'requested a full instance export',
  'csv.reference': 'Reference',
  'csv.site': 'Site',
  'csv.template': 'Template',
  'csv.section': 'Section',
  'csv.question': 'Question',
  'csv.answer': 'Answer',
  'csv.result': 'Result',
  'csv.note': 'Note',
  'csv.photos': 'Photos',
  'csv.inspector': 'Inspector',
  'csv.submittedAt': 'Submitted at',
  'csv.pass': 'pass',
  'csv.fail': 'fail',
  'csv.na': 'N/A',
  'csv.version': 'Version',
  'csv.status': 'Status',
  'csv.type': 'Question type',
  'csv.required': 'Required',
  'csv.critical': 'Critical',
  'csv.weight': 'Weight',
  'csv.title': 'Title',
  'csv.severity': 'Severity',
  'csv.assignee': 'Assignee',
  'csv.dueDate': 'Due date',
  'csv.createdAt': 'Created',
  'csv.closedAt': 'Closed',
  'csv.daysOpen': 'Days open',
  'csv.rootCause': 'Root cause',
  'csv.resolution': 'Resolution',
  'csv.compliance': 'Compliance %',
  'csv.score': 'Score',
  'csv.maxScore': 'Max score',
  'csv.inspection': 'Inspection',
  'csv.actions': 'Corrective actions',
  'mail.welcome.subject': 'Welcome to {instance}',
  'mail.welcome.body': 'You have been added to {instance} as {role}.',
  'mail.action.assigned.subject': 'Action assigned: {code}',
  'mail.action.assigned.body': '{title} is due {due}.',
  'mail.action.overdue.subject': 'Overdue action: {code}',
  'mail.action.overdue.body': '{title} passed its due date on {due}.',
  'error.required': 'Validation failed',
  'error.unauthorized': 'Authentication required',
  'error.forbidden': 'You do not have access to this resource',
  'error.not_found': 'Not found',
  'error.conflict': 'Conflict',
  'error.rate_limited': 'Too many requests, slow down',
}

const pl: typeof en = {
  'audit.inspection.submitted': 'przesłał {code} — zgodność {compliance}%',
  'audit.inspection.started': 'rozpoczął {code} w lokalizacji {site}',
  'audit.inspection.failed_item': 'odpowiedział na „{prompt}” — niezgodne',
  'audit.issue.created': 'zgłosił {code} ({severity}) — {title}',
  'audit.issue.resolved': 'zmienił {code} na rozwiązaną',
  'audit.issue.closed': 'zweryfikował i zamknął {code}',
  'audit.member.added': 'dodał {email} do instancji w roli {role}',
  'audit.org.updated': 'zaktualizował ustawienia instancji',
  'audit.export.requested': 'poprosił o pełny eksport instancji',
  'csv.reference': 'Referencja',
  'csv.site': 'Lokalizacja',
  'csv.template': 'Szablon',
  'csv.section': 'Sekcja',
  'csv.question': 'Pytanie',
  'csv.answer': 'Odpowiedź',
  'csv.result': 'Wynik',
  'csv.note': 'Notatka',
  'csv.photos': 'Zdjęcia',
  'csv.inspector': 'Inspektor',
  'csv.submittedAt': 'Data przesłania',
  'csv.pass': 'zgodne',
  'csv.fail': 'niezgodne',
  'csv.na': 'N/D',
  'mail.welcome.subject': 'Witamy w {instance}',
  'mail.welcome.body': 'Dodano Cię do {instance} w roli {role}.',
  'mail.action.assigned.subject': 'Przypisano działanie: {code}',
  'mail.action.assigned.body': '{title} jest terminowane na {due}.',
  'mail.action.overdue.subject': 'Zaległe działanie: {code}',
  'mail.action.overdue.body': '{title} przekroczyło termin {due}.',
  'error.required': 'Walidacja nie powiodła się',
  'error.unauthorized': 'Wymagane uwierzytelnienie',
  'error.forbidden': 'Brak dostępu do tego zasobu',
  'error.not_found': 'Nie znaleziono',
  'error.conflict': 'Konflikt',
  'error.rate_limited': 'Zbyt wiele żądań, zwolnij',
  'csv.version': 'Wersja',
  'csv.status': 'Status',
  'csv.type': 'Typ pytania',
  'csv.required': 'Wymagane',
  'csv.critical': 'Krytyczne',
  'csv.weight': 'Waga',
  'csv.title': 'Tytuł',
  'csv.severity': 'Poważność',
  'csv.assignee': 'Przypisano',
  'csv.dueDate': 'Termin',
  'csv.createdAt': 'Utworzono',
  'csv.closedAt': 'Zamknięto',
  'csv.daysOpen': 'Dni otwarte',
  'csv.rootCause': 'Przyczyna źródłowa',
  'csv.resolution': 'Rozwiązanie',
  'csv.compliance': 'Zgodność %',
  'csv.score': 'Wynik',
  'csv.maxScore': 'Wynik maks.',
  'csv.inspection': 'Inspekcja',
  'csv.actions': 'Działania korygujące',
}

const de: typeof en = {
  'audit.inspection.submitted': 'hat {code} eingereicht — {compliance}% konform',
  'audit.inspection.started': 'hat {code} am Standort {site} begonnen',
  'audit.inspection.failed_item': 'hat „{prompt}” beantwortet — nicht konform',
  'audit.issue.created': 'hat {code} ({severity}) gemeldet — {title}',
  'audit.issue.resolved': 'hat {code} auf gelöst gesetzt',
  'audit.issue.closed': 'hat {code} verifiziert und geschlossen',
  'audit.member.added': 'hat {email} als {role} hinzugefügt',
  'audit.org.updated': 'hat Instanzeinstellungen aktualisiert',
  'audit.export.requested': 'hat einen vollständigen Instanzexport angefordert',
  'csv.reference': 'Referenz',
  'csv.site': 'Standort',
  'csv.template': 'Vorlage',
  'csv.section': 'Abschnitt',
  'csv.question': 'Frage',
  'csv.answer': 'Antwort',
  'csv.result': 'Ergebnis',
  'csv.note': 'Notiz',
  'csv.photos': 'Fotos',
  'csv.inspector': 'Prüfer',
  'csv.submittedAt': 'Eingereicht am',
  'csv.pass': 'konform',
  'csv.fail': 'nicht konform',
  'csv.na': 'k. A.',
  'mail.welcome.subject': 'Willkommen bei {instance}',
  'mail.welcome.body': 'Sie wurden {instance} als {role} hinzugefügt.',
  'mail.action.assigned.subject': 'Maßnahme zugewiesen: {code}',
  'mail.action.assigned.body': '{title} ist fällig am {due}.',
  'mail.action.overdue.subject': 'Überfällige Maßnahme: {code}',
  'mail.action.overdue.body': '{title} hat die Frist am {due} überschritten.',
  'error.required': 'Validierung fehlgeschlagen',
  'error.unauthorized': 'Authentifizierung erforderlich',
  'error.forbidden': 'Kein Zugriff auf diese Ressource',
  'error.not_found': 'Nicht gefunden',
  'error.conflict': 'Konflikt',
  'error.rate_limited': 'Zu viele Anfragen, bitte langsamer',
  'csv.version': 'Version',
  'csv.status': 'Status',
  'csv.type': 'Fragetyp',
  'csv.required': 'Pflichtfeld',
  'csv.critical': 'Kritisch',
  'csv.weight': 'Gewicht',
  'csv.title': 'Titel',
  'csv.severity': 'Schweregrad',
  'csv.assignee': 'Zugewiesen an',
  'csv.dueDate': 'Fällig am',
  'csv.createdAt': 'Erstellt',
  'csv.closedAt': 'Geschlossen',
  'csv.daysOpen': 'Tage offen',
  'csv.rootCause': 'Ursache',
  'csv.resolution': 'Behebung',
  'csv.compliance': 'Konformität %',
  'csv.score': 'Punkte',
  'csv.maxScore': 'Max. Punkte',
  'csv.inspection': 'Inspektion',
  'csv.actions': 'Korrekturmaßnahmen',
}

const es: typeof en = {
  'audit.inspection.submitted': 'envió {code} — {compliance}% conforme',
  'audit.inspection.started': 'inició {code} en {site}',
  'audit.inspection.failed_item': 'respondió «{prompt}» — no conforme',
  'audit.issue.created': 'creó {code} ({severity}) — {title}',
  'audit.issue.resolved': 'movió {code} a resuelto',
  'audit.issue.closed': 'verificó y cerró {code}',
  'audit.member.added': 'añadió {email} a la instancia como {role}',
  'audit.org.updated': 'actualizó la configuración de la instancia',
  'audit.export.requested': 'solicitó una exportación completa de la instancia',
  'csv.reference': 'Referencia',
  'csv.site': 'Ubicación',
  'csv.template': 'Plantilla',
  'csv.section': 'Sección',
  'csv.question': 'Pregunta',
  'csv.answer': 'Respuesta',
  'csv.result': 'Resultado',
  'csv.note': 'Nota',
  'csv.photos': 'Fotos',
  'csv.inspector': 'Inspector',
  'csv.submittedAt': 'Enviado el',
  'csv.pass': 'conforme',
  'csv.fail': 'no conforme',
  'csv.na': 'N/D',
  'mail.welcome.subject': 'Bienvenido a {instance}',
  'mail.welcome.body': 'Se le ha añadido a {instance} como {role}.',
  'mail.action.assigned.subject': 'Acción asignada: {code}',
  'mail.action.assigned.body': '{title} vence el {due}.',
  'mail.action.overdue.subject': 'Acción vencida: {code}',
  'mail.action.overdue.body': '{title} superó su fecha {due}.',
  'error.required': 'La validación falló',
  'error.unauthorized': 'Se requiere autenticación',
  'error.forbidden': 'No tiene acceso a este recurso',
  'error.not_found': 'No encontrado',
  'error.conflict': 'Conflicto',
  'error.rate_limited': 'Demasiadas solicitudes, reduzca el ritmo',
  'csv.version': 'Versión',
  'csv.status': 'Estado',
  'csv.type': 'Tipo de pregunta',
  'csv.required': 'Obligatoria',
  'csv.critical': 'Crítica',
  'csv.weight': 'Peso',
  'csv.title': 'Título',
  'csv.severity': 'Gravedad',
  'csv.assignee': 'Responsable',
  'csv.dueDate': 'Fecha límite',
  'csv.createdAt': 'Creado',
  'csv.closedAt': 'Cerrado',
  'csv.daysOpen': 'Días abierto',
  'csv.rootCause': 'Causa raíz',
  'csv.resolution': 'Resolución',
  'csv.compliance': 'Cumplimiento %',
  'csv.score': 'Puntuación',
  'csv.maxScore': 'Puntuación máx.',
  'csv.inspection': 'Inspección',
  'csv.actions': 'Acciones correctivas',
}

const ar: typeof en = {
  'audit.inspection.submitted': 'قدّم {code} — {compliance}% مطابق',
  'audit.inspection.started': 'بدأ {code} في {site}',
  'audit.inspection.failed_item': 'أجاب «{prompt}» — غير مطابق',
  'audit.issue.created': 'أنشأ {code} ({severity}) — {title}',
  'audit.issue.resolved': 'نقل {code} إلى تم الحل',
  'audit.issue.closed': 'تحقق من {code} وأغلقه',
  'audit.member.added': 'أضاف {email} إلى المؤسسة بصلاحية {role}',
  'audit.org.updated': 'حدّث إعدادات المؤسسة',
  'audit.export.requested': 'طلب تصديرًا كاملاً للمؤسسة',
  'csv.reference': 'المرجع',
  'csv.site': 'الموقع',
  'csv.template': 'القالب',
  'csv.section': 'القسم',
  'csv.question': 'السؤال',
  'csv.answer': 'الإجابة',
  'csv.result': 'النتيجة',
  'csv.note': 'ملاحظة',
  'csv.photos': 'الصور',
  'csv.inspector': 'المفتش',
  'csv.submittedAt': 'تاريخ التقديم',
  'csv.pass': 'مطابق',
  'csv.fail': 'غير مطابق',
  'csv.na': 'غير متاح',
  'mail.welcome.subject': 'مرحبًا بك في {instance}',
  'mail.welcome.body': 'تمت إضافتك إلى {instance} بصلاحية {role}.',
  'mail.action.assigned.subject': 'تم إسناد إجراء: {code}',
  'mail.action.assigned.body': '{title} مستحق في {due}.',
  'mail.action.overdue.subject': 'إجراء متأخر: {code}',
  'mail.action.overdue.body': 'تجاوز {title} تاريخ الاستحقاق {due}.',
  'error.required': 'فشل التحقق',
  'error.unauthorized': 'المصادقة مطلوبة',
  'error.forbidden': 'ليس لديك صلاحية الوصول إلى هذا المورد',
  'error.not_found': 'غير موجود',
  'error.conflict': 'تعارض',
  'error.rate_limited': 'عدد كبير جدًا من الطلبات، يرجى التمهّل',
  'csv.version': 'الإصدار',
  'csv.status': 'الحالة',
  'csv.type': 'نوع السؤال',
  'csv.required': 'مطلوب',
  'csv.critical': 'حرج',
  'csv.weight': 'الوزن',
  'csv.title': 'العنوان',
  'csv.severity': 'الخطورة',
  'csv.assignee': 'المسؤول',
  'csv.dueDate': 'تاريخ الاستحقاق',
  'csv.createdAt': 'تاريخ الإنشاء',
  'csv.closedAt': 'تاريخ الإغلاق',
  'csv.daysOpen': 'أيام مفتوحة',
  'csv.rootCause': 'السبب الجذري',
  'csv.resolution': 'الإجراء التصحيحي',
  'csv.compliance': 'الامتثال %',
  'csv.score': 'النتيجة',
  'csv.maxScore': 'الحد الأقصى',
  'csv.inspection': 'تفتيش',
  'csv.actions': 'الإجراءات التصحيحية',
}

export const DICTIONARIES: Record<Locale, typeof en> = { en, pl, de, es, ar }

/** Translates a key, falling back to English and then to the key itself. */
export function translate(
  locale: string,
  key: string,
  variables: Record<string, string | number> = {},
): string {
  const base = locale.toLowerCase().split(/[-_]/)[0]! as Locale
  const dictionary = DICTIONARIES[base] ?? DICTIONARIES.en
  // `key` stays a plain string because callers build it, but a dictionary is
  // closed, so the lookup has to tolerate keys the type cannot enumerate.
  const table = dictionary as Record<string, string>
  const template = table[key] ?? (DICTIONARIES.en as Record<string, string>)[key] ?? key
  return template.replace(/\{(\w+)\}/g, (_match: string, name: string) =>
    name in variables ? String(variables[name]) : `{${name}}`,
  )
}

export const localeHeader = (locale: string): string => {
  const base = locale.toLowerCase().split(/[-_]/)[0]!
  return base === DEFAULT_LOCALE ? 'en' : `${base},${DEFAULT_LOCALE};q=0.8`
}

/**
 * The locale a downloadable file should be written in.
 *
 * `Accept-Language` wins because a CSV is opened by whoever downloaded it, not
 * by whoever is signed in; the instance default is the fallback so a customer
 * whose users all share a language gets consistent files without configuring
 * anything.
 */
export function exportLocale(acceptLanguage: string | undefined, fallback: string): Locale {
  return resolveLocale([
    ...(acceptLanguage ?? '')
      .split(',')
      .map((part) => part.split(';')[0]?.trim())
      .filter((part): part is string => Boolean(part)),
    fallback,
  ])
}
