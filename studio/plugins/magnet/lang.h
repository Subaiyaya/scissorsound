// SPDX-License-Identifier: AGPL-3.0-only
// 介面語系表。鍵就是程式裡的繁體中文原文。
// 要加一種語言：langs 加一列、每列 rows 尾端加一格，check.cpp 會抓出漏翻和缺字。
// 宿主看到的參數名稱維持原文，Cover Cooker 靠它比對參數。
#pragma once
#include "collage.h"
#include <map>
namespace magnetlang {
using namespace juce;
struct Lang { const char *code, *chip, *name, *font, *title; };
inline constexpr Lang langs[] = {{"zh-TW", "繁", "繁體中文", "Microsoft JhengHei", "PMingLiU"},
                                 {"zh-CN", "简", "简体中文", "Microsoft YaHei", "SimSun"},
                                 {"en", "EN", "English", "Microsoft JhengHei", "Georgia"},
                                 {"ja", "日", "日本語", "Yu Gothic UI", "Yu Gothic UI"},
                                 {"ko", "한", "한국어", "Malgun Gothic", "Malgun Gothic"}};
inline constexpr int count = int(std::size(langs));
struct Row { const char *key; const char *text[count - 1]; };
inline constexpr Row rows[] = {
    // 標題與關於
    {"自動修音", {"自动修音", "Live Pitch", "ピッチ補正", "실시간 음정"}},
    {"蘇白", {"苏白", "Subaiyaya", "Subaiyaya", "Subaiyaya"}},
    {"ScissorSound    /    蘇白", {"ScissorSound    /    苏白", "ScissorSound  /  Subaiyaya", "ScissorSound  /  Subaiyaya", "ScissorSound  /  Subaiyaya"}},
    {"介面插畫   /   蘇白    ·    CC BY 4.0", {"界面插画   /   苏白    ·    CC BY 4.0", "Artwork  /  Subaiyaya  ·  CC BY 4.0", "イラスト  /  Subaiyaya  ·  CC BY 4.0", "일러스트  /  Subaiyaya  ·  CC BY 4.0"}},
    {"把走音吸回來", {"把走音吸回来", "Snap it in tune", "外れた音を吸い寄せる", "빗나간 음을 착!"}},
    {"先選調性，再調修音速度", {"先选调性，再调修音速度", "Pick a key, then set the speed", "キーを選んで、速度を調整", "키를 고르고 속도를 맞추세요"}},
    {"點任意處關閉", {"点任意处关闭", "Click anywhere to close", "クリックで閉じる", "아무 곳이나 눌러 닫기"}},
    {"點圖示查看關於", {"点图标查看关于", "Click the magnet for credits", "アイコンをクリックで情報を表示", "아이콘을 누르면 정보 표시"}},
    {"關於", {"关于", "About", "情報", "정보"}},
    {"關閉關於", {"关闭关于", "Close about", "情報を閉じる", "정보 닫기"}},
    {"語言", {"语言", "Language", "言語", "언어"}},
    {"全螢幕，Esc 離開", {"全屏，Esc 退出", "Full screen, Esc to leave", "全画面、Esc で戻る", "전체 화면, Esc로 나가기"}},
    {"正在全螢幕顯示，點這裡收回來", {"正在全屏显示，点这里收回来", "Showing full screen. Click to bring it back", "全画面で表示中。クリックで戻す", "전체 화면 표시 중. 눌러서 되돌리기"}},
    // 音準區
    {"唱到", {"唱到", "You sing", "歌った音", "부른 음"}},
    {"吸到", {"吸到", "Snaps to", "吸着先", "맞춘 음"}},
    {"修正 ", {"修正 ", "Moved ", "補正 ", "보정 "}},
    {" 音分", {" 音分", " cents", " セント", " 센트"}},
    {"延遲  10 ms", {"延迟  10 ms", "Latency  10 ms", "遅延  10 ms", "지연  10 ms"}},
    {"輸入  ", {"输入  ", "In  ", "入力  ", "입력  "}},
    {"輸出  ", {"输出  ", "Out  ", "出力  ", "출력  "}},
    {"先唱一句，看看磁鐵吸到哪個音", {"先唱一句，看看磁铁吸到哪个音", "Sing a line and watch where it snaps", "ひと節歌って、吸い付く音を見てみよう", "한 소절 불러 보고 어느 음에 붙는지 보세요"}},
    // 旋鈕
    {"修音速度", {"修音速度", "Tune Speed", "補正速度", "보정 속도"}},
    {"滑音彈性", {"滑音弹性", "Elastic", "しなやかさ", "탄력"}},
    {"長音穩定", {"长音稳定", "Sustain", "ロングトーン", "긴 음 안정"}},
    {"移調", {"移调", "Pitch", "ピッチ", "음높이"}},
    {"共振峰", {"共振峰", "Formant", "フォルマント", "포먼트"}},
    {"混合", {"混合", "Mix", "ミックス", "믹스"}},
    {"移調混合", {"移调混合", "Mix", "ミックス", "믹스"}},
    {"半音", {"半音", "st", "半音", "반음"}},
    {"ms", {"ms", "ms", "ms", "ms"}},
    {"%", {"%", "%", "%", "%"}},
    {"開", {"开", "On", "オン", "켬"}},
    {"關", {"关", "Off", "オフ", "끔"}},
    {"處理後", {"处理后", "Tuned", "補正後", "보정 후"}},
    {"原音", {"原音", "Original", "原音", "원음"}},
    {"，Shift 細調，雙擊還原", {"，Shift 细调，双击还原", ", Shift for fine steps, double-click to reset", "、Shift で微調整、ダブルクリックで初期値", ", Shift 미세 조정, 더블클릭 초기화"}},
    {"輸入數值", {"输入数值", "Type a value", "数値を入力", "값 입력"}},
    {"回預設值", {"恢复默认值", "Reset to default", "初期値に戻す", "기본값으로"}},
    {"複製", {"复制", "Copy", "コピー", "복사"}},
    {"貼上", {"粘贴", "Paste", "貼り付け", "붙여넣기"}},
    // 底列
    {"調性", {"调性", "Key", "キー", "키"}},
    {"音階", {"音阶", "Scale", "音階", "음계"}},
    {"預設組合", {"预设", "Preset", "プリセット", "프리셋"}},
    {"自訂", {"自定义", "Custom", "カスタム", "사용자 지정"}},
    {"大調", {"大调", "Major", "メジャー", "장조"}},
    {"半音階", {"半音阶", "Chromatic", "半音階", "반음계"}},
    {"自然小調", {"自然小调", "Natural minor", "自然短音階", "자연 단음계"}},
    {"和聲小調", {"和声小调", "Harmonic minor", "和声短音階", "화성 단음계"}},
    {"旋律小調", {"旋律小调", "Melodic minor", "旋律短音階", "선율 단음계"}},
    {"大調五聲", {"大调五声", "Major penta.", "メジャーペンタ", "메이저 펜타"}},
    {"小調五聲", {"小调五声", "Minor penta.", "マイナーペンタ", "마이너 펜타"}},
    {"多利安", {"多利亚", "Dorian", "ドリアン", "도리안"}},
    {"藍調", {"布鲁斯", "Blues", "ブルース", "블루스"}},
    {"自然翻唱", {"自然翻唱", "Natural cover", "自然なカバー", "자연스러운 커버"}},
    {"直播穩穩唱", {"直播稳稳唱", "Steady live", "配信で安定", "방송용 안정"}},
    {"抒情保留抖音", {"抒情保留颤音", "Keep vibrato", "ビブラート重視", "비브라토 유지"}},
    {"電音硬修", {"电音硬修", "Robot voice", "ロボット声", "로봇 보이스"}},
    {"低八度疊唱", {"低八度叠唱", "Octave below", "1オクターブ下", "한 옥타브 아래"}},
    // 滑過說明
    {"越小吸得越快，0 就是電音感，越大越自然", {"越小吸得越快，0 就是电音感，越大越自然", "Lower snaps faster. 0 is the robot sound, higher is natural", "小さいほど速い。0 でロボット声、大きいほど自然", "작을수록 빨라요. 0은 로봇 소리, 클수록 자연스러움"}},
    {"越大越保留滑音和轉音，越小越貼著音準", {"越大越保留滑音和转音，越小越贴着音准", "Higher keeps slides and runs, lower sticks to the note", "大きいほどしゃくりやこぶしが残る", "클수록 꺾기와 슬라이드가 살아나요"}},
    {"長音要多穩，越大抖音越少", {"长音要多稳，越大颤音越少", "How steady long notes are. Higher means less vibrato", "伸ばす音の安定度。大きいほど揺れが減る", "긴 음의 안정감. 클수록 비브라토가 줄어요"}},
    {"整體升高或降低幾個半音，12 是一個八度", {"整体升高或降低几个半音，12 是一个八度", "Moves the voice up or down. 12 is one octave", "声全体を上下に。12 で 1 オクターブ", "목소리를 위아래로. 12는 한 옥타브"}},
    {"改聲音粗細，往左厚、往右細，音高不變", {"改声音粗细，往左厚、往右细，音高不变", "Left is deeper, right is thinner. The note stays put", "左で太く、右で細く。音程は変わらない", "왼쪽은 굵게, 오른쪽은 가늘게. 음은 그대로"}},
    {"移調聲要放多少，拉低就像多疊一軌", {"移调声要放多少，拉低就像多叠一轨", "How much shifted voice. Lower sounds like a layered take", "移調した声の量。下げると重ね録りの感じ", "이조한 소리의 양. 낮추면 겹쳐 부른 느낌"}},
    {"移調、共振峰、混合的總開關", {"移调、共振峰、混合的总开关", "Main switch for Pitch, Formant and Mix", "ピッチ、フォルマント、ミックスの元スイッチ", "음높이, 포먼트, 믹스의 전체 스위치"}},
    {"點琴鍵選要用的音，劃掉的音不會被吸過去", {"点琴键选要用的音，划掉的音不会被吸过去", "Click keys to choose notes. Crossed-out notes are skipped", "鍵盤で使う音を選ぶ。斜線の音には吸い付かない", "건반을 눌러 쓸 음을 고르세요. 빗금 음은 건너뜀"}},
    {"歌的主音，不確定就先把音階選成半音階", {"歌的主音，不确定就先把音阶选成半音阶", "The song's home note. Not sure? Set Scale to Chromatic", "曲の主音。迷ったら音階を半音階に", "노래의 으뜸음. 모르겠으면 음계를 반음계로"}},
    {"只吸到這個音階裡的音，選對了最不容易吸錯", {"只吸到这个音阶里的音，选对了最不容易吸错", "Only snaps to notes in this scale. The right one avoids mistakes", "この音階の音だけに吸い付く。合えば間違いが減る", "이 음계의 음에만 붙어요. 맞게 고르면 실수가 줄어요"}},
    {"選最像你的用法，調性和琴鍵不會被改掉", {"选最像你的用法，调性和琴键不会被改掉", "Pick what sounds like you. Key and notes stay as they are", "使い方に近いものを。キーと鍵盤は変わらない", "쓰임새에 맞게 고르세요. 키와 건반은 그대로"}},
    {"按一下比較原音和修好的聲音", {"按一下比较原音和修好的声音", "Click to compare the original with the tuned voice", "クリックで原音と補正後を聴き比べ", "눌러서 원음과 보정 후를 비교"}},
};
inline std::atomic<int> current{0};
// 語言和視窗大小是使用者偏好，不寫進工程，存檔格式與 1.0.0 完全相同。
inline File &prefs() {
    static File file =
        File::getSpecialLocation(File::userApplicationDataDirectory).getChildFile("ScissorSound/ui.settings");
    return file;
}
inline std::unique_ptr<PropertiesFile> open() {
    PropertiesFile::Options o;
    o.millisecondsBeforeSaving = -1;
    return std::make_unique<PropertiesFile>(prefs(), o);
}
inline int match(const String &code) {
    if (code.startsWithIgnoreCase("zh"))
        for (auto part : {"TW", "HK", "MO", "Hant"})
            if (code.containsIgnoreCase(part))
                return 0;
    if (code.startsWithIgnoreCase("zh"))
        return 1;
    for (int i = 2; i < count; ++i)
        if (code.startsWithIgnoreCase(langs[i].code))
            return i;
    return 2;
}
inline String lookup(const String &key) {
    const int lang = current;
    if (!lang)
        return key;
    static const std::map<String, const Row *> table = [] {
        std::map<String, const Row *> t;
        for (auto &row : rows)
            t[String::fromUTF8(row.key)] = &row;
        return t;
    }();
    auto it = table.find(key);
    return it == table.end() ? key : String::fromUTF8(it->second->text[lang - 1]);
}
inline void use(int i) {
    current = jlimit(0, count - 1, i);
    ctart::uiFont = langs[current].font;
    ctart::titleFont = langs[current].title;
}
// 宿主可用環境變數指定（給 Cover Cooker 用），其次是使用者選過的，最後看系統語言。
inline void init() {
    ctart::lookup = lookup;
    auto code = SystemStats::getEnvironmentVariable("SCISSORSOUND_LANG", {});
    if (code.isEmpty() && prefs().existsAsFile())
        code = open()->getValue("language");
    use(match(code.isEmpty() ? SystemStats::getDisplayLanguage() : code));
}
inline void choose(int i) {
    use(i);
    auto file = open();
    file->setValue("language", langs[current].code);
    file->save();
}
} // namespace magnetlang
