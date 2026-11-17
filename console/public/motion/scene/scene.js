window.READY = false;
window.DUR = 72;
window.FPS = 30;
const params = new URLSearchParams(location.search);
const settings = window.XixiRuntime || {};
const chosenStyle = settings.style || params.get("style");
const style = ["technical", "paper", "editorial"].includes(chosenStyle)
  ? chosenStyle
  : "technical";
const topic = Math.min(
  2,
  Math.max(0, Number(settings.topic ?? params.get("topic")) || 0),
);
const aspect = window.XixiMotion.formatFor(
  settings.aspect || params.get("aspect"),
).id;
const stage = document.getElementById("stage");
window.render = (time) => {
  stage.innerHTML = window.XixiMotion.sceneSvg({ style, topic, time, aspect });
};
Promise.all([document.fonts.load("16px XixiSans"), document.fonts.ready])
  .then(() => {
    window.render(Number(params.get("t")) || 29);
    window.READY = true;
  })
  .catch((error) => {
    stage.textContent = "素材加载失败：" + error.message;
    throw error;
  });
