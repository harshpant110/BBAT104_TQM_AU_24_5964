// Finds dishes as you type, and hides what does not match.
const search = document.getElementById("search");
search.addEventListener("input", () => {
  const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
  let found = false;
  for (const section of document.querySelectorAll("main section")) {
    let any = false;
    for (const dish of section.querySelectorAll("li")) {
      dish.hidden = !words.every((word) => dish.dataset.find.includes(word));
      any ||= !dish.hidden;
    }
    section.hidden = !any;
    document.querySelector(`nav a[href="#${section.id}"]`).hidden = !any;
    found ||= any;
  }
  document.getElementById("none").hidden = found;
});
