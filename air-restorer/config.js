// 貼上 Space 設定裡的直接網址，例如 https://owner-air-restorer.hf.space
const SPACE_ORIGIN = "";
// 可選填 Hugging Face 的 Space 頁面，方便登入後使用個人額度。
window.HF_SPACE_PAGE_URL = "";
window.HF_SPACE_API_URL = location.hostname === "127.0.0.1"
  ? "http://127.0.0.1:7860" : SPACE_ORIGIN;
