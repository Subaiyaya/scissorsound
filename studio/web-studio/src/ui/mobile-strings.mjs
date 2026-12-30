// SPDX-License-Identifier: AGPL-3.0-only
// 手機版才有的文字。和 strings.mjs 一樣五種語言都要齊全（tests/i18n.test.mjs 會檢查）。
export const MOBILE = {
  'zh-TW': {
    head1: '手機也能', head2: '混翻唱', lead: '放伴奏、錄人聲，點一下就混好。', lock: '不上傳',
    demoGo: '聽示範', demoSub: '12 秒，聽得出混音前後差在哪', demoWait: '混音中，馬上好', demoVoice: '示範歌聲', demoBand: '示範伴奏', demoName: '示範翻唱',
    own: '用自己的聲音', backing: '匯入伴奏', vocal: '匯入人聲', record: '直接錄人聲',
    before: '原音', after: '混音', ab: '切換原音或混音',
    mix: '一鍵混音', mixHint: '選一個最像的狀況', mixNone: '先錄或匯入人聲，這裡就能一鍵混音。', mixWho: '要混哪一軌', chain: '用到的工具，點一下可開關',
    volume: '音量', more: '更多', pan: '左右', timing: '對拍', earlier: '早一點', later: '晚一點', replace: '換檔案', clear: '清掉聲音', seek: '播放位置', empty: '還沒有聲音',
    demoNote: '這是示範', demoOwn: '換成我的歌', over: '全部清空', cleared: '清空了。', removed: '刪掉了。', took: '錄好了，按播放聽聽看。',
    recTitle: '準備錄人聲', recHead: '戴耳機錄，伴奏才不會被收進去。', recOpen: '我沒戴耳機（開啟降噪和回音消除）', recInto: '錄到「{a}」，從 {b} 開始。', recStop: '停止錄音',
    micTitle: '這裡開不了麥克風', micApp: '點「在 Safari／Chrome 開啟」就能錄音，也可以直接在這裡匯入音檔或聽示範。', micBar: 'App 內不能錄音？用 Safari／Chrome 開啟，或在這裡匯入、聽示範。',
    micDenied: '麥克風沒有開放。到瀏覽器的網站設定允許麥克風，再按一次錄音。也可以先匯入音檔。', micNone: '找不到麥克風。關掉正在使用麥克風的 App 再試，或先匯入音檔。', copy: '複製網址', copied: '網址複製好了，貼到 Safari 或 Chrome。',
    ready: '混好了', readyMeta: '24-bit WAV・{a}・{b} MB', share: '分享或存到手機', saved: '開始下載了。沒看到檔案的話，試試「分享或存到手機」。', saveApp: 'App 內建的瀏覽器可能存不了檔案。沒反應的話，請改用 Safari 或 Chrome 開啟這一頁。', shareFail: '分享沒有成功，改按「下載 WAV」。', exportFail: '匯出沒有完成。關掉其他分頁再試一次。',
    long: '這個專案比較大，手機可能會變慢。建議先關掉其他分頁和 App。', old: '這個瀏覽器太舊，聲音跑不動。請更新手機系統，或改用新版 Safari、Chrome。'
  },
  en: {
    head1: 'Mix your cover', head2: 'on your phone', lead: 'Add a backing track, record your voice, tap once to mix.', lock: 'No upload',
    demoGo: 'Play the demo', demoSub: '12 seconds. Hear before and after.', demoWait: 'Mixing, almost there', demoVoice: 'Demo voice', demoBand: 'Demo backing', demoName: 'Demo cover',
    own: 'Use your own voice', backing: 'Import backing', vocal: 'Import vocal', record: 'Record vocal',
    before: 'Before', after: 'After', ab: 'Switch between before and after',
    mix: 'One-tap mix', mixHint: 'Pick what sounds most like yours', mixNone: 'Record or import a vocal first, then mix it here in one tap.', mixWho: 'Which vocal to mix', chain: 'Tools in use. Tap to switch on or off.',
    volume: 'Volume', more: 'More', pan: 'Pan', timing: 'Timing', earlier: 'Earlier', later: 'Later', replace: 'Change file', clear: 'Clear audio', seek: 'Playback position', empty: 'No audio yet',
    demoNote: 'This is the demo', demoOwn: 'Use my song', over: 'Clear all', cleared: 'Cleared.', removed: 'Deleted.', took: 'Got it. Press play to listen.',
    recTitle: 'Ready to record', recHead: 'Wear headphones so the backing stays out of your take.', recOpen: 'No headphones (turn on noise and echo reduction)', recInto: 'Recording to “{a}” from {b}.', recStop: 'Stop recording',
    micTitle: 'The mic is not available here', micApp: 'Tap Open in Safari / Chrome to record with your mic, or import audio and try the demo right here.', micBar: 'No mic in this app? Open in Safari / Chrome, or import audio and try the demo here.',
    micDenied: 'Mic access is off. Allow the microphone in your browser’s site settings, then press record again. You can also import audio.', micNone: 'No mic found. Close other apps that use it and try again, or import audio.', copy: 'Copy link', copied: 'Link copied. Paste it into Safari or Chrome.',
    ready: 'Your mix is ready', readyMeta: '24-bit WAV · {a} · {b} MB', share: 'Share or save', saved: 'Download started. If you cannot find the file, try Share or save.', saveApp: 'Browsers inside apps may not save files. If nothing happens, open this page in Safari or Chrome.', shareFail: 'Sharing did not work. Try Download WAV.', exportFail: 'The export did not finish. Close other tabs and try again.',
    long: 'This project is large and may run slowly on a phone. Close other tabs and apps first.', old: 'This browser is too old to run the audio. Update your phone or use a current Safari or Chrome.'
  },
  ja: {
    head1: '歌ってみたを', head2: 'スマホでミックス', lead: '伴奏を入れて、歌を録って、タップ 1 回でミックス。', lock: '端末内のみ',
    demoGo: 'デモを聴く', demoSub: '12 秒でミックス前後の違いがわかります', demoWait: 'ミックス中、もうすぐです', demoVoice: 'デモの歌声', demoBand: 'デモの伴奏', demoName: 'デモカバー',
    own: '自分の声で試す', backing: '伴奏を読み込む', vocal: '歌を読み込む', record: '歌を録音する',
    before: '原音', after: 'ミックス', ab: '原音とミックスを切り替え',
    mix: 'ワンタップミックス', mixHint: '近いものを選んでください', mixNone: '歌を録るか読み込むと、ここでワンタップミックスできます。', mixWho: 'ミックスするトラック', chain: '使用中のツール。タップでオンオフ',
    volume: '音量', more: 'その他', pan: '左右', timing: 'タイミング', earlier: '早める', later: '遅らせる', replace: 'ファイルを変更', clear: '音を消す', seek: '再生位置', empty: 'まだ音がありません',
    demoNote: 'これはデモです', demoOwn: '自分の曲にする', over: 'すべて消す', cleared: '消しました。', removed: '削除しました。', took: '録れました。再生して聴いてみてください。',
    recTitle: '歌を録る準備', recHead: 'イヤホンをつけると、伴奏がマイクに入りません。', recOpen: 'イヤホンなし（ノイズとエコーを抑える）', recInto: '「{a}」に {b} から録音します。', recStop: '録音を止める',
    micTitle: 'ここではマイクを使えません', micApp: '「Safari／Chrome で開く」をタップすると録音できます。ここで音声を読み込むか、デモも試せます。', micBar: 'アプリ内で録音できないときは Safari／Chrome で開くか、ここで読み込みやデモをどうぞ。',
    micDenied: 'マイクが許可されていません。ブラウザのサイト設定で許可してから、もう一度録音を押してください。音声の読み込みもできます。', micNone: 'マイクが見つかりません。マイクを使っているアプリを閉じてもう一度試すか、音声を読み込んでください。', copy: 'リンクをコピー', copied: 'コピーしました。Safari か Chrome に貼り付けてください。',
    ready: 'ミックスができました', readyMeta: '24-bit WAV・{a}・{b} MB', share: '共有または保存', saved: 'ダウンロードを始めました。見つからないときは「共有または保存」を試してください。', saveApp: 'アプリ内ブラウザではファイルを保存できないことがあります。反応がなければ、このページを Safari か Chrome で開いてください。', shareFail: '共有できませんでした。「WAV をダウンロード」を試してください。', exportFail: '書き出しが終わりませんでした。ほかのタブを閉じてもう一度試してください。',
    long: 'プロジェクトが大きいため、スマホでは遅くなることがあります。先にほかのタブやアプリを閉じてください。', old: 'このブラウザは古く、音を処理できません。スマホを更新するか、新しい Safari か Chrome を使ってください。'
  },
  ko: {
    head1: '커버곡 믹스를', head2: '폰에서 바로', lead: '반주를 넣고, 노래를 녹음하고, 한 번만 탭하면 믹스 완료.', lock: '업로드 없음',
    demoGo: '데모 듣기', demoSub: '12초면 믹스 전후 차이가 들려요', demoWait: '믹스 중, 거의 다 됐어요', demoVoice: '데모 목소리', demoBand: '데모 반주', demoName: '데모 커버',
    own: '내 목소리로 해 보기', backing: '반주 가져오기', vocal: '보컬 가져오기', record: '보컬 녹음하기',
    before: '원음', after: '믹스', ab: '원음과 믹스 전환',
    mix: '원탭 믹스', mixHint: '가장 비슷한 상황을 고르세요', mixNone: '보컬을 녹음하거나 가져오면 여기서 한 번에 믹스할 수 있어요.', mixWho: '믹스할 트랙', chain: '사용 중인 도구예요. 탭해서 켜고 끌 수 있어요.',
    volume: '음량', more: '더 보기', pan: '좌우', timing: '박자 맞춤', earlier: '더 빠르게', later: '더 늦게', replace: '파일 바꾸기', clear: '소리 지우기', seek: '재생 위치', empty: '아직 소리가 없어요',
    demoNote: '지금은 데모예요', demoOwn: '내 노래로 바꾸기', over: '모두 지우기', cleared: '모두 지웠어요.', removed: '삭제했어요.', took: '녹음했어요. 재생해서 들어 보세요.',
    recTitle: '보컬 녹음 준비', recHead: '이어폰을 쓰면 반주가 마이크에 들어가지 않아요.', recOpen: '이어폰 없음(소음과 에코 줄이기)', recInto: '‘{a}’에 {b}부터 녹음해요.', recStop: '녹음 정지',
    micTitle: '여기서는 마이크를 쓸 수 없어요', micApp: '‘Safari/Chrome에서 열기’를 탭하면 녹음할 수 있어요. 여기서 오디오를 가져오거나 데모를 들어도 돼요.', micBar: '앱에서 녹음이 안 되나요? Safari/Chrome에서 열거나 여기서 가져오기와 데모를 써 보세요.',
    micDenied: '마이크가 허용되지 않았어요. 브라우저의 사이트 설정에서 허용한 뒤 녹음을 다시 눌러 주세요. 오디오를 가져와도 돼요.', micNone: '마이크를 찾을 수 없어요. 마이크를 쓰는 다른 앱을 닫고 다시 시도하거나 오디오를 가져오세요.', copy: '링크 복사', copied: '복사했어요. Safari나 Chrome에 붙여 넣으세요.',
    ready: '믹스가 완성됐어요', readyMeta: '24-bit WAV · {a} · {b} MB', share: '공유 또는 저장', saved: '다운로드를 시작했어요. 파일이 안 보이면 ‘공유 또는 저장’을 눌러 보세요.', saveApp: '앱 안의 브라우저에서는 파일이 저장되지 않을 수 있어요. 반응이 없으면 Safari나 Chrome에서 이 페이지를 열어 주세요.', shareFail: '공유하지 못했어요. ‘WAV 다운로드’를 눌러 보세요.', exportFail: '내보내기를 끝내지 못했어요. 다른 탭을 닫고 다시 시도해 주세요.',
    long: '프로젝트가 커서 휴대폰에서는 느려질 수 있어요. 다른 탭과 앱을 먼저 닫아 주세요.', old: '브라우저가 오래되어 소리를 처리할 수 없어요. 휴대폰을 업데이트하거나 최신 Safari 또는 Chrome을 사용해 주세요.'
  },
  'zh-CN': {
    head1: '手机也能', head2: '混翻唱', lead: '放伴奏、录人声，点一下就混好。', lock: '不上传',
    demoGo: '听示范', demoSub: '12 秒，听得出混音前后差在哪', demoWait: '混音中，马上好', demoVoice: '示范歌声', demoBand: '示范伴奏', demoName: '示范翻唱',
    own: '用自己的声音', backing: '导入伴奏', vocal: '导入人声', record: '直接录人声',
    before: '原音', after: '混音', ab: '切换原音或混音',
    mix: '一键混音', mixHint: '选一个最像的情况', mixNone: '先录或导入人声，就能在此一键混音。', mixWho: '要混哪一轨', chain: '用到的工具，点一下可切换',
    volume: '音量', more: '更多', pan: '左右', timing: '对拍', earlier: '早一点', later: '晚一点', replace: '换文件', clear: '清掉声音', seek: '播放位置', empty: '还没有声音',
    demoNote: '现在是示范', demoOwn: '换成我的歌', over: '全部清空', cleared: '清空了。', removed: '删掉了。', took: '录好了，按播放听听看。',
    recTitle: '准备录人声', recHead: '戴耳机录，伴奏才不会被收进去。', recOpen: '我没戴耳机（打开降噪和回声消除）', recInto: '录到“{a}”，从 {b} 开始。', recStop: '停止录音',
    micTitle: '此处打不开麦克风', micApp: '点“在 Safari／Chrome 打开”就能录音，也可以直接在此导入音频或听示范。', micBar: 'App 内不能录音？用 Safari／Chrome 打开，或在此导入、听示范。',
    micDenied: '麦克风没有允许。到浏览器的网站设置允许麦克风，再按一次录音。也可以先导入音频。', micNone: '找不到麦克风。关掉正在使用麦克风的 App 再试，或先导入音频。', copy: '复制网址', copied: '网址复制好了，粘贴到 Safari 或 Chrome。',
    ready: '混好了', readyMeta: '24-bit WAV・{a}・{b} MB', share: '分享或存到手机', saved: '开始下载了。没看到文件的话，试试“分享或存到手机”。', saveApp: 'App 内置的浏览器可能存不了文件。没反应的话，请改用 Safari 或 Chrome 打开这一页。', shareFail: '分享没有成功，改按“下载 WAV”。', exportFail: '导出没有完成。关掉其他标签页再试一次。',
    long: '这个项目比较大，手机可能会变慢。建议先关掉其他标签页和 App。', old: '这个浏览器太旧，声音跑不动。请更新手机系统，或改用新版 Safari、Chrome。'
  }
};
