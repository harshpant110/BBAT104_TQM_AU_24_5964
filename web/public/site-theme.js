// Runs before the page is drawn. Guests choose for themselves: it has nothing to do with the staff screens on the same computer.
if (localStorage.getItem("guest-theme") === "light") document.documentElement.dataset.theme = "light";
