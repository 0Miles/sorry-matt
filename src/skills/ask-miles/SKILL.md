---
name: ask-miles
description: 路由 sorry-matt skills，依目前情境指出唯一、可直接執行的下一個 skill
disable-model-invocation: true
---

# ask-miles：現在該用哪個？

輸出一條路由建議：把目前情境對應到下列一個分支；分支中的 invocation 是請使用者執行的下一步。

- **想釐清需求計畫或決策，但懶得親自回答問題** → `/grill-them`。讓兩個 subagent 對打，
  輸出限於結論與待裁決事項，停在規劃階段。
- **要開始新任務，或剛完成 grill-me／grill-with-docs，還沒有 spec 或 tickets** →
  `/take-this`。承接既有 grilling；沒有時從證據建立需求脈絡，只有重大分歧才開 grill-them，
  再寫成 spec 與 tickets。
- **Tickets 已備妥，現在要完成它們** → `/get-to-work`。依 tracker 設定逐票平行實作與驗收，
  GitHub 上每張票一支 PR（審查過、CI 綠就合併），Local Markdown 每條線交付一條整合分支，直到初始票集完成或明確卡住。
- **人不在場，想把既有 grilling、規劃到實作整段交出去，票多且能平行，需求足以收斂並有可靠驗收** →
  `/have-it-all-done`。通過風險閘門後自主跑完 take-this → get-to-work，只在單一裁決點
  問你要裁的事。
- **票少、彼此串成一條，或你會在場邊看邊決定** → 不用本套 skill：用 agent 內建的 plan mode 定計畫，核准後直接實作。
- **Tracker tickets 與本地工作散在各處，想先理出順序** → `/issue-chain`。依 configured
  tracker 整理成線性工作鏈並指出唯一下一步；全程只讀。
- **有人送來 GitHub PR 要審查** → `/review-pr <PR>`。審查 PR 包含的改動，並在 GitHub 發布
  建議與修改要求。
- **想單獨重審 sorry-matt 流程裡的一張票（不發 PR 評語）** → `/prove-it <票>`。以整合分支為 fixed
  point，用證據鏈、實跑與只限本票 diff 的突變審 ticket 分支，結論寫進該票的接續紀錄；
  `get-to-work` 收票會自己呼叫它。
- **當 Agent 講太多廢話、抓不到重點時** → `/no-bullshit`。結論先講，客套全砍；
  事實、條件與不確定程度照留。
- **工作已合併，想安全收掉本地分支與多餘 worktrees** → `/clean-it-up`。只刪除有合併證據且
  狀態乾淨的項目；遠端分支必須另外明確授權。
- **要在前端專案第一次用前端 skills，或想從頭重建專案的元件地圖** → `/set-up-ui-skills`。
  探查元件庫、tokens 與共用元件，一次問完，確認草稿後寫出 `docs/agents/ui.md`。
- **既有的一段 UI 難看或難用，想重做但功能行為不變** → `/make-this-shit-pretty <頁面或元件>`。
  走完整段旅程找出問題，交給你裁一次，再小步改寫並逐步驗證。
- **情境是 triage、bug 診斷、wayfinder 或 prototype** → `/ask-matt`；它是 matt skills 的 router。

完成判準：只推薦一個最符合情境的 skill（或內建的 plan mode），說明命中的分支，並提供可直接複製的 invocation。
資訊不足以唯一判定時，先指出並請使用者補齊唯一的最小缺口；取得裁決後再輸出單一路由。
