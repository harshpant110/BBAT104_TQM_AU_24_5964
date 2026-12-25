// Runs before the page is drawn, so nothing flashes. Each tab remembers its own look; the account decides after sign-in, see src/theme.ts.
{
  const theme = sessionStorage.getItem("theme");
  if (theme) Object.assign(document.documentElement.dataset, { theme, mode: sessionStorage.getItem("mode") ?? "dark" });
}
