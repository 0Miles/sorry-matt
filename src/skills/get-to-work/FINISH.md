# get-to-work：收官

本檔是流水線停止之後的收官：tick 的 `judge` 指到這裡時全文讀取。線級三道關的順序、併入基底與完整驗證的指令都
由 tick 發下；這裡只寫要你判斷或撰寫的部分。

## `integrate: ticket-pr`

`ticket-pr` 下（#200）每張票各自是一個交付單位：沒有整合分支，也沒有總 PR。下面線級的三道關（精簡、併入基底、
完整驗證）、`review-guide.mjs` 與總 PR 都不做 —— 併入基底在每支 PR 合併前做（`pr-merge` 的 push phase），跨票的
重複留給之後的 run；完整驗證就是每支 PR 合併前、PR head 上的 CI。tick 的 finish gate 照 #196 的 `delivered` 定義
檢查：有合併 SHA，或有留給人合併的紀錄，而且每張 delivered 的票都記了 PR。

- **對帳表**：`wrap-up` 的 `meta.tickets` 每張票一列（合票的成員票各佔一列，`lead` 指向主票，同列主票那一支 PR）：
  PR 連結、所屬 stack（由下往上）、合併狀態（`merged` 已合併、`in-queue` 在 queue、`left-for-human` 留給人合併、
  `waiting-upstream` 等上游、`not-merged` 未併入）、merge SHA 與 PR head 的 CI 結果。照它寫進最終輸出的對帳表。
- **留給人合併的 PR**：`meta.humanWork` 逐條寫進人工作業清單，附 `merge-gate.mjs` 的 decision 與 reason；同一個
  stack 的照合併順序排（最底下的先），指令是 `gh stack merge <PR> --yes --squash`。
- **驗收改過而留給人的 PR**（#243）：代答裁定改過驗收的票，`wrap-up` 另列在 `meta.amended`：PR、裁定檔
  （`rulings`）、每次修改前後的驗收（`amendments` 的 `before`／`after` 檔與 `removed`／`added`）、審查過的 head（PR
  轉 ready 時 CI 綠的那個），以及兩條指令：`check`（`integrate.mjs pr-merge --authorized`，即 merge gate）與 `record`
  （`pr-merge --merged`）。它們照樣在 `meta.humanWork` 與人工作業清單上；收官不合併它們，留給 `have-it-all-done`
  的交棒一次問（它第 4 節）。在 stack 裡的不列：`gh stack merge` 綁不住 head，照舊留給人。交棒時使用者授權的每一支：
  1. 跑 `check`。它照跑每一道關，不因授權略過：最新一次審查是 pass、PR 仍 open 且 head 等於審查過的 head、不在
     stack 裡、ci.mjs 在該 head 上是 green、`merge-gate.mjs` 判 `merge` 或 `queue`。輸出的 `send.status` 是 `host`
     時，以自己的工具在使用者的權限設定下送出它給的 `gh pr merge <PR> --match-head-commit <head>`（不 `--admin`、
     不 auto-merge）；它是確認呼叫，背靠背排在最後。`human` 時不送，`failed` 列出沒過的關，該 PR 留在人工作業清單並
     附上它們。
  2. 送出後跑 `record`：記下 merge SHA，清掉 left-for-human 紀錄，清掉本地 worktree 與分支。PR 還在 merge queue
     裡（`record` 以 3 拒絕）時，人工作業清單寫明它在 queue 中與 PR URL。合併後票仍 open（基底不是預設分支）就照下面
     「關票」以留言指向 PR 關閉。
  3. 送出的指令與放行結果記進 ledger 第 5 欄，算在本 run 的合併授權內（`ASKING.md` 第 5 節）。

  沒授權、沒回答，或 `check` 沒過的，維持 left-for-human，留在人工作業清單。
- **潤稿**：只有留給人合併的 PR 會收到 tick 發的 `pr-polish` judge：依 `ASKING.md` 第 6 節呼叫 Skill tool 帶入
  `no-bullshit` 潤 PR body（保留 `Closes` 行），以 `gh pr edit <PR> --body-file <檔>` 寫回。本 run 自己合併的 PR
  不潤。
- **版本號**（#228）：repo 的規則檔要求每次交付 bump 版本號（例如 plugin manifest 的 `version`）時，票級 PR 不碰
  版本號 —— 並行的 PR 會在同一行互相衝突。收官時，本 run 合併或留給人合併的票裡只要有一張改到該版本號涵蓋的檔案，
  就以自己的工具從最新的基底開一支只 bump 版本號的 PR（subject 不帶票 ID，body 列出這次涵蓋的票），照合併授權送
  合併（沒有授權就留給人合併，進人工作業清單），把它寫進交付報告。repo 沒有這種規則時不做。
- 收官時不會有還在 `awaiting-merge` 的票：tick 以 fallback 喚醒等 merge queue 合完才收官。PR 被關而沒合併時不等
  （#220）：tick 發 `pr-closed` judge，record `reopen`（以自己的工具在使用者權限設定下 `gh pr reopen <PR>`，合併再以
  `pr-send` 確認呼叫交回）或 `stuck`。等待階段連續 3 次喚醒都讀不到同一個狀況（ref 不見、tip 不同步、CI 查詢失敗、
  排隊的票沒有 PR 或分支）時，tick 發 `unreadable` judge，record `wait` 或 `stuck`；
  每次觸發與結果都記在 state 的 `judgeLog`。

每條線先過**線級的三道關**，順序固定：

1. **精簡**：對整條線累積的改動做一次品質收斂 —— 復用、簡化、效率、抽象層級。跨票的重複只有整併之後才看得見，
   所以在這裡做一次。你不自己呼叫 `simplify`，整條線的 diff 也不進你的 context：tick 發一個前景 spawn
   （`general-purpose`，`description` 照 `brief.mjs` 檔頭是 `simplify <整合分支>`），派工檔由 tick 寫好。照發，
   只收它回的兩行。精簡 agent 先依整條線的改動判斷要不要精簡：
   - 只改文件、只有刪除、只改設定或資料檔、沒有新增邏輯時**跳過精簡**，不呼叫 `simplify`。
   - 有新增或改寫的邏輯，且可能有重複實作、可復用函式、可拿掉的分支或間接層時要做。
   - 拿不準時要做。不設行數門檻：看改了什麼，不看改了多少。

   要做時它在整合 worktree 呼叫 Skill tool 帶入 `simplify`。套用的修法收成**一個獨立 commit**（subject
   `refactor: simplify <整合分支>`，不帶票 ID；body 列出套用的修法，與每個退掉的修法及一行理由），沒有修法就不
   commit。它回報三種結果之一並附一行理由，你以 `--outcome` 與 `--value` 記錄：`applied`（有 commit）、`none`
   （做了、沒有修法）、`skipped`（判斷不需要、沒有呼叫 `simplify`）。`skipped` 的線由 tick 在收尾的 `wrap-up`
   列出：理由寫進自答清單，線列進結尾摘要。流程設定 `simplify: false` 時整步不做，不派任何 agent。
2. **併入基底**：把最新的基底尖端合併進整合分支，綠燈要跑在最新基底上才算數。衝突交給整併 agent，判準照
   [`SKILL.md`](SKILL.md) 第 2 節「合併衝突」：一邊是這條線（各票票面與 commit message），另一邊是基底
   （`git log --format=%B <merge-base>..<併入的基底 ref>`），目標是讓線的意圖落在最新基底上；`description` 照
   `brief.mjs` 檔頭以整合分支為目標。整併 agent 無法安全解決時，這條線**未併入**：交付物與人工作業清單寫明衝突的
   檔案與嘗試的基底 SHA，交付一律留給人合併。
3. **完整驗證**：整合分支最新 SHA 的結果才有效 —— 他票整併、衝突解法、紅燈修正、精簡與併入基底都會讓較早的綠燈
   過期。紅就走 [`RED-LIGHT.md`](RED-LIGHT.md)。報告寫出驗證的 SHA、來源（CI，或本機與原因；本機時另寫
   `verify.mjs` 輸出的 `source`）與併入的基底 SHA；未併入的線照樣驗證未併入的樹。CI 不涵蓋整合分支或沒有
   `origin` 的線，全套只在這裡本機驗證一次：審查只跑受影響範圍，整併後也不驗。紅時 tick 從線上最舊的整併 SHA
   起逐一本機驗證，第一個紅的就是最早的紅 SHA，再發下紅燈處置。

接著依模式交付每條線：

- **GitHub**：建立「線整合分支 → 基底分支」的**總 PR**，body 的主體是**逐票導覽**。先在整合 worktree 跑
  `scripts/review-guide.mjs sorry-matt/runs/<run>/guide/<line-slug>.plan.json`（計畫檔欄位在腳本檔頭：`base` 是
  `origin/<基底分支>`，`web` 取 `gh repo view --json url --jq .url`，`tickets` 是 state 裡整併過這條線的每張票，含
  後來成為缺口的，帶 merge SHA、ticket 分支、票名、凍結時的 `blockedBy` 與接續紀錄的連結）。結束代碼 3 時照
  `missing` 與 `warnings` 核對 state 的 merge SHA 與分支名、修正計畫檔重跑；仍找不到就在該票那節寫明「commit
  範圍對不到」，不猜範圍。Body 依輸出寫，順序固定：
  1. **審查門檻提醒**：`size.over` 為 true 時，第一段寫出行數與門檻，建議照逐票導覽按 commit 範圍一張一張審。
  2. **逐票導覽**：每張完成票一節，照 `tickets` 的 `order`。每節寫：標題（順序、票號與票名）；每個 merge 的
     `compare` 連結、commit 數與 `stat`，紅燈修正的 `-ci` merge 另列；改了什麼 —— 對每個 `range` 各跑一次
     `git log --format=%B <range>` 彙整，不以票號搜尋 commit（別票 commit body 提到的票號會被抓進來）；接續紀錄的
     連結；`resolved` 的 merge 附 `remergeDiff` 指令並註明只能在本機（git 2.36 以上）看；退回次數；**未驗證（測試超時）**
     的測試（#242：`node scripts/run-test.mjs summary --record <run 目錄>/tick/tests/<票>.jsonl` 的 `untested`，
     沒有就不寫）；節末 `Closes #N`。
     合票（#205，state 的 `members`）是一節：標題列出整組的票號，主票在前，再逐張寫票名與它的驗收項，節末每張票
     各一行 `Closes #N`。
  3. **線級 commit**：`lineCommits` 逐項附連結與用途，含衝突解法的附 `remergeDiff` 指令。
  4. **缺口**：卡住與待裁決的票，不寫 `Closes`；在線上有 merge 的附它的 commit 範圍。

  總 PR body 依 `ASKING.md` 第 6 節潤稿；潤稿後門檻提醒仍在開頭，每個 commit 連結與每行 `Closes #N` 仍要在。
- **Local Markdown**：保留線整合分支供人審查與合併；記錄 branch name 與 tip SHA，再移除整合 worktree。票據狀態與
  實作一同留在該分支，不模擬 PR 或 close。

線交付完成後呼叫 Skill tool 帶入 `clean-it-up`，照它的證據規則收掉本 run 產生的 ticket worktree 與已合併的本地
分支。**待人審查的交付物不在清理範圍**：Local Markdown 的線整合分支與尚未合併的總 PR 來源分支一律保留。遠端分支
仍須使用者在本次明確授權，不為此另開提問。

**合併**：GitHub 模式在總 PR 的 CI 轉綠後，照 `ASKING.md` 第 5 節「需要授權的動作」決定送不送 `gh pr merge`；
未併入或驗證未過的線不送，總 PR 留給人合併。送出前跑 `scripts/merge-gate.mjs --repo <owner>/<repo> --base <基底分支>`：
`decision` 是 `merge` 或 `queue` 就送同一個 `gh pr merge <PR>`（`queue` 不帶合併策略也不帶 `--admin`），`human`
就不送，改列人工作業清單並附 `reason` 與 `requiredChecks` 或失敗的查詢。它是確認呼叫，留到清理之後送出。送出後回報
已合併，或仍在 queue 中與 PR URL；仍在 queue 中的總 PR，關票照「留給人合併」處理。

**關票**在 `gh pr merge` 送出之後做。GitHub 只在 PR 指向 repo 預設分支時解析 `Closes`；預設分支以
`gh repo view --json defaultBranchRef --jq .defaultBranchRef.name` 查得：

- 總 PR 已合併：確認每張完成票都已關閉，合票的每張成員票也算。基底不是預設分支，或合併後仍 open 的票，由主持人依 tracker 契約的 Close
  逐張關閉，留言指向總 PR。
- 總 PR 留給人合併、且基底不是預設分支：人工作業清單列出合併後要執行的關票指令。

**線的觀察票**（#205）：一條線的審查觀察與 pre-existing 都在同一張 raw ticket。收官時 tick 發下
`observations-final` judge：對照線的最終 tip 逐項讀程式碼，在那張票上標「仍存在」或「已由 <票>（<SHA>）解決」，
不加新項目；記 `checked`。收尾 judge 等它記完才發。

**後續票**（#244，profile `observations: follow-up`）：收官等每條線的觀察票都判過去處、每張後續票的
`follow-up-close` 都記完、run 結束時的 open issue 數也數完，才發收尾。

- **`follow-up-close`**：在那張觀察票留言寫結果（`ticket-pr`：PR 連結與 merge commit；其他：線上的 merge commit）與逐項
  是否修掉，沒修的逐項標原因。全部修掉時記 `closed`：`ticket-pr` 下 PR 的 `Closes` 行在合併進預設分支時已關掉它，
  沒關就 `gh issue close`；`aggregate-pr` 下它和其他完成票一樣隨總 PR 關（下面「關票」）；Local Markdown 照 tracker
  慣例改 `Status`，commit 到線上。有沒修的記 `kept-open`：保持 open（合併時被關掉就重開），總 PR body 裡它那節不寫
  `Closes`。沒合併（卡住、待裁決、留給人合併）的後續票只有 `kept-open`。
- **open issue 數**：開始時（第一個派票點之前）與收尾前各數一次 —— GitHub 由 tick 跑 `gh issue list --state open`，
  Local Markdown 由 tick 發 judge 請你數狀態不是 done／closed 的票檔，以 `counted --value <n>` 記下。
- **對帳表**：凍結票與後續票**分開列**。凍結票照下面「最終輸出」的對帳表（`ticket-pr` 下 `meta.tickets` 只有凍結票）；
  後續票照 `wrap-up` 的 `meta.followUps.added`（票、線、來源觀察票、終局、merge SHA、PR、`follow-up-close` 的結果），
  沒成為後續票的觀察票照 `meta.followUps.notAdded` 逐條附理由。接著寫 run 開始與結束時的 open issue 數
  （`meta.openIssues` 的 `start` 與 `end`；數不到的是 null，寫明數不到）。

**最終輸出**：每條線的總 PR 或整合分支、併入的基底 SHA（未併入時標明）、完整驗證的 SHA 與來源、涵蓋全部初始
票的**對帳表**（`state.mjs show`，含每張票的退回次數，每列指向接續紀錄；合票的成員票各佔一列，終局、merge SHA
與接續紀錄同主票，並寫明屬於哪個合票）、**本 run 的計量與預算**（state 的
`usage`，停下時含 `stop`）與**分段計量**、需授權動作的結果（ledger 第 5 欄）、**跳過精簡的線**（`wrap-up` 的
`meta.simplifySkipped`，每條附理由；沒有就不列）、**未驗證（測試超時）的測試**（`wrap-up` 的 `meta.untested`，
每張票列出最新一次超時、沒有結果的測試指令；沒有就不列），以及期間新開的 raw tickets 清單並請使用者執行 `/triage`。
分段計量是 `scripts/spawns.mjs <ledger 所在目錄>/<run>.counters.json` 輸出的 `byType` 與 `byTicket` 原樣附上；沒有 counters 檔或腳本以非 0 結束時，寫明本 run 沒有分段計量與原因，不自己估。
接著把本 run 每張票寫成一列跨 run 的回顧紀錄（#156）：
`scripts/retro.mjs record --state <state 檔> --counters <ledger 所在目錄>/<run>.counters.json --ledger <ledger 檔>`。
它在 run 結束時就跑，因為 Claude Code 會定期清掉舊的 transcript，事後才撈，token 數可能已經不見了。輸出只看結束代碼與
`gaps`（每個 token 數為 null 的原因）：以非 0 結束不擋收尾，在結尾摘要寫明沒有回顧紀錄與原因；`gaps` 不是空的時，結尾摘要
一行列出哪些 token 數因此是 null。報表（`retro.mjs report`）由人在事後跑，不在這裡跑。獨立執行時，
輸出後把 ledger 第一行改成 `<!-- sorry-matt:run ended -->`；由 `have-it-all-done` 組合時不改，留給它的交棒。

完成判準：精簡的修法與併入基底各是自己的 commit；總 PR body 有依 `review-guide.mjs` 輸出寫的逐票導覽，
`size.over` 為 true 時開頭有門檻提醒；未併入的線寫明衝突檔案與嘗試的基底 SHA，並留給人合併；每條線恰有一項
可供人合併的交付，或已依 `merge-gate.mjs` 的決定送出合併並回報；已合併的總 PR，其完成票都已關閉，關鍵字不生效的
在人工作業清單有關票指令；`observations: follow-up` 時對帳表分開列出凍結票與後續票，並寫出 run 開始與結束時的 open issue 數；`retro.mjs record` 已跑過，以非 0 結束時結尾摘要寫明原因；輸出列出了對帳表、需授權動作的結果與計量（含分段計量或沒有的原因），以及跳過精簡的線，
其理由在自答清單；獨立執行時 ledger 第一行已是 ended 標記。
