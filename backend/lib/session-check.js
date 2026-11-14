// true quando a página parece ser a tela de login.
export async function looksLikeLogin(page, loginUrlPattern) {
  if (loginUrlPattern && page.url().toLowerCase().includes(loginUrlPattern.toLowerCase())) return true;
  const visiblePasswords = await page.locator('input[type=password]:visible').count();
  return visiblePasswords > 0;
}
