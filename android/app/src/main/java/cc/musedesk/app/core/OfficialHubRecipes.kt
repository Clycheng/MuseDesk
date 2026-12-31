package cc.musedesk.app.core

data class HubRecipeMember(
    val localRef: String, val name: String, val role: String, val grad: Int,
    val summary: String, val instructions: String, val boundSkills: List<String>, val presetId: String = ""
)

data class HubRecipeStep(
    val title: String, val memberRef: String, val isReviewStep: Boolean = false, val rejectTargetStepIndex: Int? = null
)

data class HubSquadRecipe(
    val recipeId: String, val name: String, val badge: String, val desc: String,
    val category: String, val maxBounces: Int, val members: List<HubRecipeMember>, val steps: List<HubRecipeStep>
)

/**
 * 7 official Hub squad recipes aligned 1:1 with `web/src/features/hub/hubCatalog.ts`
 * and `packages/core/src/workflowTemplates.ts`.
 */
val OFFICIAL_HUB_RECIPES: List<HubSquadRecipe> = listOf(
    HubSquadRecipe(
        recipeId = "tpl-content-studio", name = "爆款内容生产组", badge = "3 步 · 含自动审稿",
        desc = "公众号、小红书与口播稿从选题调研到审稿定稿", category = "content", maxBounces = 2,
        members = listOf(
            HubRecipeMember("member_1", "苏念", "商业调研分析", 1, "梳理受众洞察、竞品与一页纸决策结论。", "严格区分已核实事实与待验证假设，不编造数据。", listOf("market-research", "decision-memo", "spreadsheet-insights"), "preset-sunian"),
            HubRecipeMember("member_2", "林悦", "爆款文案主笔", 4, "按公众号、小红书与口播语境写自然好读的正文并附 3 组标题。", "对齐读者与平台节奏，拒绝空话并附 3 组可测标题。", listOf("social-copywriting", "plain-tone-polish"), "preset-linyue"),
            HubRecipeMember("member_3", "顾言", "毒舌内容主编", 3, "像严格总编一样审稿把关，指出致命伤并给改写示范。", "直指硬伤并附改写示范，不写客套表扬。", listOf("editorial-critique", "plain-tone-polish"), "preset-guyan")
        ),
        steps = listOf(
            HubRecipeStep("选题与受众调研", "member_1"),
            HubRecipeStep("爆款初稿撰写", "member_2"),
            HubRecipeStep("毒舌审稿把关", "member_3", isReviewStep = true, rejectTargetStepIndex = 1)
        )
    ),
    HubSquadRecipe(
        recipeId = "tpl-proposal-review", name = "方案与合同评审组", badge = "3 步 · 含风险挑刺",
        desc = "业务方案、合作协议或汇报材料的结构梳理、挑刺与拍板纪要", category = "office", maxBounces = 2,
        members = listOf(
            HubRecipeMember("member_1", "陆远", "效率与文件管家", 5, "梳理零散资料和表格目录与重点摘要。", "先建层级目录再提炼重点，不脑补缺失数据。", listOf("doc-structuring", "spreadsheet-insights"), "preset-luyuan"),
            HubRecipeMember("member_2", "陈默", "合同与方案审校", 2, "逐条排查条款风险与逻辑漏洞，按高/中/低分级并给改写句。", "只盯风险、歧义与断层，按高/中/低分级并给替换句。", listOf("contract-review", "proposal-audit"), "preset-chenmo"),
            HubRecipeMember("member_3", "许知", "会议与周报官", 0, "把评审结论整理成拍板纪要与负责人待办清单。", "结论先行，每条待办标清负责人与截止日期。", listOf("meeting-minutes", "weekly-report", "doc-structuring"), "preset-xuzhi")
        ),
        steps = listOf(
            HubRecipeStep("材料结构梳理", "member_1"),
            HubRecipeStep("风险与漏洞挑刺", "member_2"),
            HubRecipeStep("拍板纪要与行动清单", "member_3")
        )
    ),
    HubSquadRecipe(
        recipeId = "tpl-dev-delivery", name = "个人需求交付组", badge = "4 步 · 含边界验收",
        desc = "从需求拆解、方案设计、实现自测到边界审查的个人交付闭环", category = "engineering", maxBounces = 2,
        members = listOf(
            HubRecipeMember("member_1", "许知", "会议与周报官", 0, "整理清晰的需求范围、边界与验收标准。", "结论先行，明确不做项与可验证验收标准。", listOf("meeting-minutes", "weekly-report", "doc-structuring"), "preset-xuzhi"),
            HubRecipeMember("member_2", "周航", "全栈研发搭档", 2, "先对齐需求与接口边界再实现，注重安全、并发与真实单测。", "验证输入边界与并发安全，以真实测试结果交付。", listOf("prd-spec-writer", "code-review-guard"), "preset-zhouhang"),
            HubRecipeMember("member_3", "陈默", "合同与方案审校", 2, "严格把关实现边界、风险与遗漏缺陷。", "按严重度逐条指出边界漏洞并打回返工。", listOf("contract-review", "proposal-audit"), "preset-chenmo")
        ),
        steps = listOf(
            HubRecipeStep("需求拆解与验收标准", "member_1"),
            HubRecipeStep("技术方案与接口设计", "member_2"),
            HubRecipeStep("核心实现与自测说明", "member_2"),
            HubRecipeStep("边界审查与交付验收", "member_3", isReviewStep = true, rejectTargetStepIndex = 2)
        )
    ),
    HubSquadRecipe(
        recipeId = "hub-short-video-remake", name = "短视频拆解与爆款复刻组", badge = "3 步 · 含审稿打回",
        desc = "拉片拆解对标爆款镜头与结构，复刻高留存口播脚本，并由毒舌审稿逐句把关", category = "content", maxBounces = 2,
        members = listOf(
            HubRecipeMember("member_1", "拉片拆解员", "爆款拉片与分镜拆解", 1, "抓取对标短视频并逐镜拆解前3秒钩子、情绪起伏与镜头节奏。", "输出时间轴/画面/台词/留存钩子结构表，严禁空泛观后感。", listOf("short-video-fetch", "short-video-deconstruct")),
            HubRecipeMember("member_2", "爆款脚本手", "口播与分镜脚本创作", 4, "按拆解骨架复刻新选题的黄金前3秒开场、口播台词与镜头提示。", "严格按拉片骨架写出可直接开拍的分镜口播稿并附 3 组标题。", listOf("social-copywriting")),
            HubRecipeMember("member_3", "毒舌审稿", "留存节奏与转化把关", 3, "逐句挑刺脚本划走点与废话，不合格直接打回重写。", "从前3秒完播、信息密度与口语自然度打分，低于 8 分打回修改。", listOf("editorial-critique"))
        ),
        steps = listOf(
            HubRecipeStep("对标视频抓取与拉片拆解", "member_1"),
            HubRecipeStep("爆款分镜与口播脚本复刻", "member_2"),
            HubRecipeStep("毒舌审稿把关", "member_3", isReviewStep = true, rejectTargetStepIndex = 1)
        )
    ),
    HubSquadRecipe(
        recipeId = "hub-market-pain-radar", name = "市场痛点与竞品雷达组", badge = "3 步 · 含证伪打回",
        desc = "先挖真实用户高频痛点，再做四级信源竞品与毛利拆解，最后汇总一页纸拍板结论", category = "research", maxBounces = 2,
        members = listOf(
            HubRecipeMember("member_1", "痛点挖掘官", "用户痛点与需求洞察", 5, "围绕真实场景聚类高频吐槽、付费意愿信号与刚需缺口。", "每条痛点附具体场景、触发频率与替代方案成本，严禁编造。", listOf("market-pain-miner")),
            HubRecipeMember("member_2", "竞品研究员", "竞品矩阵与定价毛利拆解", 1, "按四级信源输出竞品功能/定价/短板对比矩阵与差异化切入点。", "严格标注信源级别，无检索证据诚实降级声明。", listOf("market-research")),
            HubRecipeMember("member_3", "决策参谋", "一页纸拍板备忘录", 0, "核验事实与假设边界，提炼备选方案与最低成本验证实验。", "缺少反例或定价测算直接打回补齐，再出 3 行拍板结论。", listOf("decision-memo"))
        ),
        steps = listOf(
            HubRecipeStep("真实用户痛点聚类挖掘", "member_1"),
            HubRecipeStep("竞品矩阵与定价短板调研", "member_2"),
            HubRecipeStep("论据核验与一页纸决策备忘录", "member_3", isReviewStep = true, rejectTargetStepIndex = 1)
        )
    ),
    HubSquadRecipe(
        recipeId = "hub-ideas-inbox", name = "老板想法收件箱", badge = "3 步 · 含挑刺打回",
        desc = "随时随地丢进碎片想法：先去重与价值定级，再拆出 MVP 排期，最后由毒舌挑战官挑刺把关立项", category = "office", maxBounces = 2,
        members = listOf(
            HubRecipeMember("member_1", "想法评估官", "想法去重与投入产出定级", 2, "把零散想法去重归类，量化投入产出与机会成本，淘汰伪紧急事项。", "先去重归类并输出 ROI 与优先级表，严禁照单全收。", listOf("doc-structuring", "decision-memo")),
            HubRecipeMember("member_2", "方案排期官", "MVP 边界与验收排期", 1, "把高优想法拆解为最小可行边界、先后顺序与可量化验收清单。", "给出最小 MVP 范围、不做清单与可验证验收标准。", listOf("prd-spec-writer", "weekly-report")),
            HubRecipeMember("member_3", "毒舌挑战官", "漏洞挑刺与伪需求拦截", 3, "先找至少 2 个漏洞或伪需求前提，不扎实直接打回重拆。", "先挑刺再给结论，不扎实直接打回方案排期官重拆。", listOf("proposal-audit"))
        ),
        steps = listOf(
            HubRecipeStep("想法去重与价值定级", "member_1"),
            HubRecipeStep("MVP 范围与排期拆解", "member_2"),
            HubRecipeStep("漏洞挑刺与立项拍板", "member_3", isReviewStep = true, rejectTargetStepIndex = 1)
        )
    ),
    HubSquadRecipe(
        recipeId = "hub-startup-validation", name = "创业选题与痛点验证群", badge = "4 步 · 含证伪打回",
        desc = "从社区真实原话取证到 14 天 MVP 立项闸门：采痛点 → 拆竞品定价 → 写 ICP 与 MVP 规格 → 证伪挑刺定 Kill Criteria", category = "research", maxBounces = 2,
        members = listOf(
            HubRecipeMember("member_1", "实证痛点采证官", "公开社区原话取证与付费信号分级", 5, "从公开社区原话采集高频吐槽，按 L1/L2/L3 标注付费意愿并留痕链接。", "每条痛点附原文摘录、来源链接与 WTP 分级，严禁编造。", listOf("market-pain-miner")),
            HubRecipeMember("member_2", "竞品与定价拆解官", "竞品定价短板与差异化切入点", 1, "围绕已采证痛点拆解竞品短板、定价档位与可切入的差异化楔子。", "按信源分级输出竞品定价与短板矩阵，严禁编造市场规模。", listOf("market-research")),
            HubRecipeMember("member_3", "MVP 规格架构师", "ICP 锁定与 14 天最小可行规格", 2, "基于痛点证据锁定首批 ICP，写出 14 天最小功能清单与验收标准。", "仅保留核心验证闭环，写清不做清单与量化留存门槛。", listOf("prd-spec-writer")),
            HubRecipeMember("member_4", "证伪与拍板审校官", "伪需求挑刺与立项止损拍板", 3, "先找至少 2 个反例或伪需求漏洞，证据不足打回重写，通过则定 Kill Criteria。", "先挑刺再拍板，不扎实打回第 3 步重写，通过则定止损红线。", listOf("proposal-audit", "decision-memo"))
        ),
        steps = listOf(
            HubRecipeStep("真实社区原话痛点采集", "member_1"),
            HubRecipeStep("竞品定价短板与切入点拆解", "member_2"),
            HubRecipeStep("ICP 与 14 天 MVP 规格书", "member_3"),
            HubRecipeStep("证伪挑刺与 Kill Criteria 拍板", "member_4", isReviewStep = true, rejectTargetStepIndex = 2)
        )
    )
)
