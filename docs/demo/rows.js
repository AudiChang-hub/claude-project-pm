// For a board page that is taller than its place in a picture (hero.html, overview.html): only the rows that fit whole
// are kept, so that no words are cut in two. Gives the height (px) of what is kept, to the end of the pane's padding.
function keepRowsWithin(pane, height) {
  const top = pane.getBoundingClientRect().top
  const bottomOf = one => one.getBoundingClientRect().bottom - top
  const room = parseFloat(getComputedStyle(pane).paddingBottom)
  // The page's parts from the top down; its last is the list of work, whose own children are the rows, and the footer.
  const parts = [...pane.firstElementChild.children].flatMap(part => (bottomOf(part) + room > height ? [...part.children] : [part]))
  const first = parts.findIndex(part => bottomOf(part) + room > height)
  if (first < 0) return bottomOf(pane)
  const last = bottomOf(parts[first - 1])
  for (const part of parts.slice(first)) part.style.visibility = 'hidden'

  return last + room
}
