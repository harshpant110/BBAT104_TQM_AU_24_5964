// Runs before the page is drawn, so a light-theme screen never flashes dark.
if (localStorage.getItem("theme") === "light") document.documentElement.dataset.theme = "light";
