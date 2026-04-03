const monthSelect = document.querySelector("#month");
const yearSelect = document.querySelector("#year");
const applyButton = document.querySelector("#apply");
const title = document.querySelector(".hero-card h2");
const subtitle = document.querySelector(".hero-card p");

const monthNames = {
  1: "Muharram",
  2: "Safar",
  3: "Rabi' al-Awwal",
  4: "Rabi' al-Thani",
  5: "Jumada al-Ula",
  6: "Jumada al-Thani",
  7: "Rajab",
  8: "Sha'ban",
  9: "Ramadan",
  10: "Shawwal",
  11: "Dhu al-Qi'dah",
  12: "Dhu al-Hijjah",
};

applyButton.addEventListener("click", () => {
  const month = monthNames[monthSelect.value];
  const year = yearSelect.value;
  title.textContent = "Abu Dhabi";
  subtitle.textContent = `${month} ${year} visibility update loaded.`;
});
