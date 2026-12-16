/**
 * Filters a long list of checkboxes or radios as the user types, as in the prototype.
 * Without JavaScript the filter is hidden and the full list is shown.
 * @param {HTMLElement} filter
 */
function initFilter(filter) {
  const input = filter.querySelector('input')
  const count = filter.querySelector('.app-filter__count')
  const items = [
    ...document.querySelectorAll(
      `${filter.dataset.appFilter} :is(.govuk-checkboxes__item, .govuk-radios__item)`
    )
  ]

  input.addEventListener('input', () => {
    const query = input.value.trim().toLowerCase()

    items.forEach((item) => {
      item.hidden = !item.textContent.toLowerCase().includes(query)
    })
    const shown = items.filter((item) => !item.hidden).length
    count.textContent = query ? `Showing ${shown} of ${items.length}` : ''
  })

  // Stop Enter in the filter box submitting the form.
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault()
    }
  })

  filter.querySelectorAll('[data-app-select]').forEach((button) => {
    button.addEventListener('click', () => {
      items
        .filter((item) => !item.hidden)
        .forEach((item) => {
          item.querySelector('input').checked =
            button.dataset.appSelect === 'all'
        })
    })
  })
}

export default {
  init: () => document.querySelectorAll('[data-app-filter]').forEach(initFilter)
}
