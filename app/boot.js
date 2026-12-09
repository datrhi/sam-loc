document.getElementById("splash-retry").onclick = () => location.reload();
try {
  await import("./app.js");
  document.body.removeAttribute("aria-busy");
  document.getElementById("splash").remove();
} catch (e) {
  document.getElementById("splash-status").textContent =
    "Chưa mở được bàn bài. Hãy thử lại.";
  document.getElementById("splash-retry").hidden = false;
  console.error(e);
}
