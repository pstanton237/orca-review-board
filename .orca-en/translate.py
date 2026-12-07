#!/usr/bin/env python3
# One-off: replace Chinese UI strings with English. Longest keys first so phrases win over fragments.
import pathlib, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent

T = {
    # manifest
    "对话审查看板：打开或收起右侧栏": "Review Board: Toggle right sidebar",
    "对话审查看板：立即刷新": "Review Board: Refresh now",
    "把助手已回复的对话留在「待我审查」中间态，直到你回复或手动确认完成；支持按工作区筛选、快捷回复与底栏提醒，已完成模块默认隐藏。":
        "Keeps conversations the assistant has replied to in a \"Needs review\" state until you reply or mark them done. Filter by workspace, quick reply, status bar badge; the Done section is hidden by default.",
    "点击打开或收起对话审查看板": "Click to toggle the Review Board",
    "默认工作区范围": "Default workspace scope",
    "看板打开时默认查看全部工作区，还是只跟随当前所在的工作区。": "Show all workspaces when the board opens, or follow only the current workspace.",
    "全部工作区": "All workspaces",
    "仅当前工作区": "Current workspace only",
    "显示「已完成」模块": "Show the \"Done\" section",
    "默认隐藏已完成对话，只保留「待我审查」和「进行中」；开启后会在面板底部展示可折叠的已完成列表。":
        "Done conversations are hidden by default, leaving only \"Needs review\" and \"In progress\". When on, a collapsible Done list appears at the bottom of the panel.",
    "显示助手最后回复摘要": "Show the assistant's last reply preview",
    "在「待我审查」卡片中直接展示助手最后一条回复的前几行，方便快速审查。": "Show the first lines of the assistant's last reply on \"Needs review\" cards for quick review.",
    "进入待审查时桌面提醒": "Desktop notification when review is ready",
    "当有对话回复完毕并自动进入「待我审查」时，弹出系统桌面通知。": "Show a desktop notification when a conversation finishes replying and moves to \"Needs review\".",
    "首次启用时将历史静默对话归为已完成": "Mark existing idle conversations as done on first run",
    "避免首次打开看板时被大量历史旧对话刷屏；之后只要这些对话有新回复，仍会自动进入「待我审查」。":
        "Avoids flooding the board with old conversations on first open. If they get a new reply later, they still move to \"Needs review\".",
    "忽略的工作区名称": "Ignored workspace names",
    "不想在审查看板里跟踪的工作区名称，多个名称用英文逗号或中文逗号隔开（例如：归档项目, 临时草稿）。":
        "Workspace names to exclude from the board, separated by commas (e.g. archive, scratch).",
    "例如：归档项目, 临时草稿": "e.g. archive, scratch",
    "对话审查看板": "Review Board",
    # panel.tsx
    "刷新失败：": "Refresh failed: ",
    "确认完成失败：": "Mark done failed: ",
    "确认完成失败": "Mark done failed",
    "移回待审失败：": "Move back to review failed: ",
    "移回待审失败": "Move back to review failed",
    "打开工作区失败：": "Open workspace failed: ",
    "读取失败：": "Read failed: ",
    "读取失败": "Read failed",
    "发送回复失败：": "Send reply failed: ",
    "读取完整回复": "Loading full reply",
    "收起摘要": "Collapse",
    "看全文": "Full text",
    "快捷回复": "Quick reply",
    "输入回复，回车发送": "Type a reply, Enter to send",
    "交上游主控审": "Upstream coordinator reviews",
    "子任务收尾中": "Child tasks finishing",
    " 子任务`": " child tasks`",
    " 个子任务`": " child tasks`",
    "`交 ": "`",
    " 审`": " reviews`",
    "`等 ": "`Waiting on ",
    "加载审查看板": "Loading Review Board",
    "正在同步各工作区对话...": "Syncing conversations across workspaces...",
    "`全部工作区（待审 ${data.counts.review} / 运行 ${data.counts.working}）`":
        "`All workspaces (review ${data.counts.review} / running ${data.counts.working})`",
    "跟随当前工作区：": "Follow current workspace: ",
    "跟随当前工作区": "Follow current workspace",
    "`待审 ${w.reviewCount}`": "`review ${w.reviewCount}`",
    "`运行 ${w.workingCount}`": "`running ${w.workingCount}`",
    ">待审 {": ">Review {",
    "刷新看板": "Refresh board",
    "立即重新同步对话状态": "Resync conversation status now",
    "筛选工作区": "Filter workspace",
    "同步受阻": "Sync blocked",
    "关闭提示": "Dismiss",
    "} 条": "}",
    "」暂无待审查": "\" has nothing to review",
    "`「${effectiveWorkspace}": "`\"${effectiveWorkspace}",
    "暂无待审查对话": "Nothing to review",
    "`其他工作区还有 ${data.counts.review} 条待审查对话。`": "`${data.counts.review} conversations need review in other workspaces.`",
    "助手回复后会自动停在这里，直到你回复或手动点「确认完成」。": "Conversations land here after the assistant replies, until you reply or click \"Mark done\".",
    "查看全部工作区（": "View all workspaces (",
    "当前没有正在运行的对话。": "No conversations are running.",
    "已完成（": "Done (",
    "暂无已确认完成的对话。": "No conversations marked done yet.",
    "需你拍板": "Needs decision",
    "确认完成": "Mark done",
    "去处理": "Handle",
    "去查看": "Go to chat",
    "移回待审": "Move back to review",
    # worker.ts
    "`待审查 ${counts.review}${suffix}`": "`Review ${counts.review}${suffix}`",
    "` / 进行中 ${counts.working}`": "` / In progress ${counts.working}`",
    "`有 ${counts.review} 条对话等待你审查，点击打开审查看板`": "`${counts.review} conversations need your review. Click to open the Review Board`",
    "`进行中 ${counts.working}`": "`In progress ${counts.working}`",
    "`有 ${counts.working} 条对话正在运行，点击打开审查看板`": "`${counts.working} conversations running. Click to open the Review Board`",
    "当前没有待审查对话，点击打开审查看板": "Nothing to review. Click to open the Review Board",
    "读取 Orca 会话列表失败": "Failed to read Orca session list",
    "`待你审查：${one.title}`": "`Needs your review: ${one.title}`",
    "`工作区「${one.workspace}」已回复，等待你确认。`": "`Workspace \"${one.workspace}\" replied and is waiting for you.`",
    "`有 ${visibleNew.length} 条新回复待你审查`": "`${visibleNew.length} new replies need your review`",
    "该对话已关闭或不存在": "This conversation is closed or no longer exists",
    "该对话正在等你拍板处理，请先点「去查看」回复或放行": "This conversation is waiting for your decision. Click \"Go to chat\" to reply or approve first",
    "已确认完成": "Marked done",
    "已移回待我审查": "Moved back to Needs review",
    "`已切到工作区「${session.workspace}」，点击「${session.title}」即可继续`": "`Switched to workspace \"${session.workspace}\". Click \"${session.title}\" to continue`",
    "`待审查 ${snap.counts.review}，进行中 ${snap.counts.working}`": "`Review ${snap.counts.review}, in progress ${snap.counts.working}`",
    # orcaCli.ts (user-visible messages only; Orca UI-tree match patterns are left alone)
    "Orca 命令执行失败": "Orca command failed",
    "无法连接 Orca 运行时": "Cannot reach the Orca runtime",
    "对话标题为空": "Conversation title is empty",
    "无法读取 Orca 窗口元素": "Cannot read Orca window elements",
    "点击目标对话标签失败": "Failed to click the conversation tab",
    "未在当前窗口找到对应对话标签": "Conversation tab not found in the current window",
    "读取对话列表失败": "Failed to read conversation list",
    "读取后台子任务状态失败": "Failed to read background task status",
    "未分组工作区": "Ungrouped workspace",
    "未命名对话": "Untitled conversation",
    "缺少 bot 名称或会话编号": "Missing bot name or session id",
    "打开 bot 对话失败": "Failed to open bot chat",
    "bot 对话已打开但未获得焦点": "Bot chat opened but did not get focus",
    "`请在左侧栏点击工作区「${session.workspace}」中的「${session.title}」`": "`In the left sidebar, open \"${session.title}\" in workspace \"${session.workspace}\"`",
    "`未能自动切到该标签，请在左侧栏打开「${session.workspace}」中的「${session.title}」`": "`Could not switch to the tab automatically. Open \"${session.title}\" in \"${session.workspace}\" from the left sidebar`",
    "`已打开工作区「${session.workspace}」，点击「${session.title}」即可`": "`Opened workspace \"${session.workspace}\". Click \"${session.title}\"`",
    "请输入回复内容": "Enter a reply",
    "终端类智能体请点击「去查看」后在终端中回复": "For terminal agents, click \"Go to chat\" and reply in the terminal",
    "发送回复失败": "Send reply failed",
    "已发送回复，状态已切回进行中": "Reply sent; status is back to In progress",
    "读取对话记录失败": "Failed to read conversation history",
    "...（完整回复较长，请点击「去查看」回到原对话阅读全文）": "...(reply truncated; click \"Go to chat\" to read the full text)",
    "暂未读到助手正文回复。": "No assistant reply found yet.",
    # state.ts
    " [代码段] ": " [code] ",
    # comments
    "「待我审查」and「进行中」": "\"Needs review\" and \"In progress\"",
    "「已完成」is": "\"Done\" is",
    "(进行中,": "(In progress,",
    "(待我审查,": "(Needs review,",
    "(已完成,": "(Done,",
    "clicks「确认完成」": "clicks \"Mark done\"",
    "on 「去查看」 inside": "on \"Go to chat\" inside",
    "\"跟随当前工作区\"": "\"Follow current workspace\"",
    # standalone words last
    "审查看板": "Review Board",
    "待审查": "Needs review",
    "待我审查": "Needs review",
    "进行中": "In progress",
    "收起": "Hide",
    "回复": "Reply",
    "发送": "Send",
}

SOURCES = ["orca-plugin.json", "src/panel.tsx", "src/worker.ts", "src/orcaCli.ts", "src/state.ts"]
TESTS = ["src/panel.test.tsx", "src/worker.test.ts", "src/state.test.ts", "src/panel.check.ts"]

keys = sorted(T, key=len, reverse=True)
for rel in SOURCES + TESTS:
    p = ROOT / rel
    s = p.read_text()
    out = s
    if rel in TESTS:
        # Tests: only translate UI strings they assert on, not fixture data.
        out = out.replace("/已完成（/", "/Done \\(/").replace("/已完成（1）/", "/Done \\(1\\)/")
        out = out.replace("/已确认完成/", "/Marked done/").replace("/确认完成/", "/Mark done/")
        out = out.replace("/查看全部工作区（1）/", "/View all workspaces \\(1\\)/")
        out = out.replace("'筛选工作区'", "'Filter workspace'").replace("'已确认完成'", "'Marked done'")
    else:
        for k in keys:
            out = out.replace(k, T[k])
    if out != s:
        p.write_text(out)
        print("updated", rel)
