/**
 * Scroll-spy for the operations guide sidebar.
 *
 * Highlights whichever section is currently under the reader. Kept as a
 * separate asset so `render.ts` stays a pure function and so the emitted HTML
 * pages contain no inline event handlers.
 */
;(() => {
  const links = Array.prototype.slice.call(document.querySelectorAll('.nav-link'))
  const sections = links.map((l) => document.querySelector(l.getAttribute('href'))).filter(Boolean)

  const setActive = (id) => {
    links.forEach((l) => l.classList.toggle('active', l.getAttribute('href') === '#' + id))
  }

  if (!('IntersectionObserver' in window) || sections.length === 0) return

  const observer = new IntersectionObserver(
    (entries) => {
      const visible = entries
        .filter((e) => e.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
      if (visible.length) setActive(visible[0].target.id)
    },
    { rootMargin: '-10% 0px -75% 0px', threshold: 0 },
  )

  sections.forEach((s) => observer.observe(s))

  window.addEventListener('hashchange', () => setActive(window.location.hash.slice(1)))

  if (window.location.hash) {
    const initial = document.querySelector(window.location.hash)
    if (initial) setActive(initial.id)
  }
})()