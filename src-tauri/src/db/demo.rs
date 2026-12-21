//! 示例数据播种与数据重置。
//!
//! 从 `db` 主模块拆出：这里是一大段演示用数据，日常开发不需要读它。

use super::*;

pub fn seed_demo(conn: &Connection) -> Result<(), String> {
    if get_setting(conn, "demo_seeded")?.as_deref() == Some("1") {
        return Ok(());
    }
    let moment = now();
    let stamp = timeutil::iso(moment);
    let today = moment.date_naive();
    let day = timeutil::today_key(moment);
    let today_n = {
        use chrono::Datelike;
        moment.weekday().number_from_monday()
    };
    let every_day = "1,2,3,4,5,6,7";
    let not_today = (1..=7)
        .filter(|value| *value != today_n)
        .map(|value| value.to_string())
        .collect::<Vec<_>>()
        .join(",");
    let clock = |delta: i64| -> String {
        let shifted = moment + Duration::minutes(delta);
        if shifted.date_naive() != today {
            if delta < 0 {
                "00:00".into()
            } else {
                "23:59".into()
            }
        } else {
            shifted.format("%H:%M").to_string()
        }
    };
    let later_today = {
        let candidate = moment + Duration::hours(3);
        if candidate.date_naive() == today && candidate > moment + Duration::minutes(40) {
            candidate
        } else if (moment + Duration::minutes(50)).date_naive() == today {
            moment + Duration::minutes(50)
        } else {
            moment + Duration::hours(14)
        }
    };
    let chore_due = {
        let candidate = moment + Duration::hours(2);
        if candidate.date_naive() == today {
            candidate
        } else {
            moment
        }
    };

    let tx = conn
        .unchecked_transaction()
        .map_err(|err| err.to_string())?;
    tx.execute(
        "UPDATE projects SET status = 'paused', updated_at = ?1 WHERE status = 'active'",
        params![stamp],
    )
    .map_err(|err| err.to_string())?;
    tx.execute(
        "UPDATE subprojects SET status = 'paused', updated_at = ?1 WHERE status = 'active'",
        params![stamp],
    )
    .map_err(|err| err.to_string())?;

    let delivery = insert_project(&tx, "客户交付", "这个月把合同签下来", "active", &stamp)?;
    let launch = insert_project(&tx, "产品发布", "官网和报名链接可用", "active", &stamp)?;
    let team = insert_project(&tx, "团队运转", "这周的协作不断档", "active", &stamp)?;
    let hiring = insert_project(&tx, "招聘补位", "补齐产品和设计缺口", "active", &stamp)?;
    let content = insert_project(&tx, "内容运营", "保持周更，别断档", "active", &stamp)?;
    let planning = insert_project(&tx, "下季度规划", "下季度只保留三条线", "upcoming", &stamp)?;
    let _campaign = insert_project(&tx, "市场活动", "展会物料先停着", "paused", &stamp)?;
    let _finance = insert_project(&tx, "财务结算", "等财务窗口再开", "paused", &stamp)?;
    let archived = insert_project(&tx, "旧系统迁移", "去年已经切完", "archived", &stamp)?;

    let quote_target = (today + Duration::days(5)).format("%Y-%m-%d").to_string();
    let accept_target = (today + Duration::days(12)).format("%Y-%m-%d").to_string();
    let quote = insert_sub(
        &tx,
        delivery,
        "报价确认",
        "客户书面接受第三版报价",
        Some(&quote_target),
        "active",
        &timeutil::iso(moment - Duration::minutes(40)),
        None,
        &stamp,
    )?;
    let contract = insert_sub(
        &tx,
        delivery,
        "合同盖章",
        "双方都盖完章并回传扫描件",
        None,
        "active",
        &stamp,
        None,
        &stamp,
    )?;
    let payment = insert_sub(
        &tx,
        delivery,
        "首付款跟进",
        "首款到账并开票",
        Some(&accept_target),
        "active",
        &timeutil::iso(moment - Duration::hours(5)),
        None,
        &stamp,
    )?;
    let handover = insert_sub(
        &tx,
        delivery,
        "交付清单",
        "验收项全部勾完",
        None,
        "active",
        &stamp,
        None,
        &stamp,
    )?;
    let _old_plan = insert_sub(
        &tx,
        delivery,
        "旧方案",
        "旧报价方案归档，不再改",
        None,
        "paused",
        &timeutil::iso(moment - Duration::days(6)),
        None,
        &stamp,
    )?;
    let _kickoff = insert_sub(
        &tx,
        delivery,
        "启动会纪要",
        "纪要已同步双方",
        None,
        "done",
        &timeutil::iso(moment - Duration::days(3)),
        None,
        &stamp,
    )?;
    let homepage = insert_sub(
        &tx,
        launch,
        "官网文案",
        "首页能讲清产品是做什么的",
        None,
        "active",
        &stamp,
        None,
        &stamp,
    )?;
    let signup = insert_sub(
        &tx,
        launch,
        "报名页联调",
        "表单能提交并收到通知",
        None,
        "active",
        &timeutil::iso(moment - Duration::hours(8)),
        None,
        &stamp,
    )?;
    let tracking = insert_sub(
        &tx,
        launch,
        "埋点核对",
        "报名按钮的点击被记下来",
        None,
        "active",
        &stamp,
        None,
        &stamp,
    )?;
    let faq = insert_sub(
        &tx,
        launch,
        "FAQ 文案",
        "十个高频问题写完",
        None,
        "active",
        &stamp,
        None,
        &stamp,
    )?;
    let _gray = insert_sub(
        &tx,
        launch,
        "灰度开关",
        "先对内部打开",
        None,
        "paused",
        &timeutil::iso(moment - Duration::days(1)),
        None,
        &stamp,
    )?;
    let assets = insert_sub(
        &tx,
        launch,
        "素材归档",
        "终稿都在网盘对应文件夹",
        None,
        "done",
        &timeutil::iso(moment - Duration::days(1)),
        None,
        &stamp,
    )?;
    let _mail = insert_sub(
        &tx,
        launch,
        "邮件模板",
        "报名成功邮件已上线",
        None,
        "done",
        &timeutil::iso(moment - Duration::days(2)),
        None,
        &stamp,
    )?;
    let weekly = insert_sub(
        &tx,
        team,
        "周报材料",
        "周五能发出这周的三件进展",
        None,
        "active",
        &timeutil::iso(moment - Duration::days(4)),
        None,
        &stamp,
    )?;
    let _one_on_one = insert_sub(
        &tx,
        team,
        "一对一纪要",
        "本周两场已记完",
        None,
        "active",
        &stamp,
        None,
        &stamp,
    )?;
    let _tools = insert_sub(
        &tx,
        team,
        "工具账单",
        "订阅费用对上",
        None,
        "done",
        &timeutil::iso(moment - Duration::days(5)),
        None,
        &stamp,
    )?;
    let jd = insert_sub(
        &tx,
        hiring,
        "JD 定稿",
        "产品和设计各一版",
        None,
        "active",
        &stamp,
        None,
        &stamp,
    )?;
    let interview = insert_sub(
        &tx,
        hiring,
        "一面安排",
        "本周排出三场",
        None,
        "active",
        &timeutil::iso(moment - Duration::hours(20)),
        None,
        &stamp,
    )?;
    let _offer = insert_sub(
        &tx,
        hiring,
        "Offer 沟通",
        "谈妥一候选人",
        None,
        "paused",
        &timeutil::iso(moment - Duration::days(2)),
        None,
        &stamp,
    )?;
    let topics = insert_sub(
        &tx,
        content,
        "周更选题",
        "下周三题定好",
        None,
        "active",
        &stamp,
        None,
        &stamp,
    )?;
    let script = insert_sub(
        &tx,
        content,
        "短视频脚本",
        "两条可拍的脚本",
        None,
        "active",
        &stamp,
        None,
        &stamp,
    )?;
    let _library = insert_sub(
        &tx,
        content,
        "素材库整理",
        "分类和命名统一",
        None,
        "done",
        &timeutil::iso(moment - Duration::days(4)),
        None,
        &stamp,
    )?;
    let _scope = insert_sub(
        &tx,
        planning,
        "范围草案",
        "三条线各自写清不做什么",
        None,
        "paused",
        &timeutil::iso(moment - Duration::days(2)),
        None,
        &stamp,
    )?;
    let _roadmap = insert_sub(
        &tx,
        planning,
        "路线草图",
        "按月排一版",
        None,
        "paused",
        &timeutil::iso(moment - Duration::days(1)),
        None,
        &stamp,
    )?;
    let _migration = insert_sub(
        &tx,
        archived,
        "数据核对",
        "旧库记录抽查通过",
        None,
        "archived",
        &timeutil::iso(moment - Duration::days(40)),
        None,
        &stamp,
    )?;

    for (id, progress, percent) in [
        (quote, "doing", Some(65i64)),
        (contract, "doing", Some(30)),
        (payment, "not_started", None),
        (handover, "not_started", None),
        (homepage, "doing", Some(40)),
        (signup, "doing", Some(55)),
        (tracking, "doing", Some(20)),
        (faq, "not_started", None),
        (assets, "done", None),
        (weekly, "doing", Some(15)),
        (jd, "doing", Some(70)),
        (interview, "doing", Some(35)),
        (topics, "doing", Some(50)),
        (script, "not_started", None),
    ] {
        tx.execute(
            "UPDATE subprojects SET kind = 'regular', progress = ?2, progress_percent = ?3 WHERE id = ?1",
            params![id, progress, percent],
        )
        .map_err(|err| err.to_string())?;
    }
    for id in [_kickoff, _mail, _tools, _library] {
        tx.execute(
            "UPDATE subprojects SET kind = 'regular', progress = 'done', progress_percent = NULL WHERE id = ?1",
            params![id],
        )
        .map_err(|err| err.to_string())?;
    }

    let quote_task = insert_item(
        &tx,
        "task",
        "改第三版报价",
        "客户昨晚回了修改点，先对齐口径。",
        Some(delivery),
        Some(quote),
        Some(1),
        Some(&timeutil::iso(moment - Duration::hours(2))),
        Some(25),
        "doing",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        Some(&timeutil::iso(moment - Duration::minutes(12))),
        None,
        None,
        &stamp,
    )?;
    let legal_task = insert_item(
        &tx,
        "task",
        "把修改意见回给法务",
        "今天要处理，但还没到最后半小时。",
        Some(delivery),
        Some(contract),
        Some(1),
        Some(&timeutil::iso(later_today)),
        Some(50),
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;
    let copy_task = insert_item(
        &tx,
        "task",
        "写首页主标题",
        "没有硬截止的重要任务。",
        Some(launch),
        Some(homepage),
        Some(1),
        None,
        Some(90),
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;
    let chore_id = insert_item(
        &tx,
        "task",
        "核对报名按钮",
        "不重要，今天到期，只进杂事，不单独弹窗。",
        Some(launch),
        Some(tracking),
        Some(0),
        Some(&timeutil::iso(chore_due)),
        None,
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;
    tx.execute(
        "UPDATE items SET urgent = 1 WHERE id = ?1",
        params![chore_id],
    )
    .map_err(|err| err.to_string())?;
    insert_item(
        &tx,
        "task",
        "收集本周完成的三件事",
        "子任务已经四天没动，用来触发停滞提醒。",
        Some(team),
        Some(weekly),
        Some(1),
        Some(&timeutil::iso(moment + Duration::days(2))),
        Some(25),
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "task",
        "补一页案例",
        "重要且快到点，但被推迟到几小时后，所以现在不弹。",
        Some(delivery),
        Some(quote),
        Some(1),
        Some(&timeutil::iso(moment + Duration::minutes(10))),
        Some(25),
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        Some(&timeutil::iso(moment + Duration::hours(4))),
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "task",
        "临时加一张海报",
        "已经放弃，不应出现在今天或收集箱。",
        Some(launch),
        Some(homepage),
        Some(0),
        None,
        Some(50),
        "dropped",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "task",
        "上传终稿到网盘",
        "这条子任务已经做完。",
        Some(launch),
        Some(assets),
        Some(1),
        None,
        Some(15),
        "done",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        Some(&stamp),
        &stamp,
    )?;
    insert_item(
        &tx,
        "task",
        "对齐首付款节点",
        "和客户确认打款时间。",
        Some(delivery),
        Some(payment),
        Some(1),
        Some(&timeutil::iso(moment + Duration::days(3))),
        Some(25),
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "task",
        "验收项列一版",
        "先列内部版再给客户。",
        Some(delivery),
        Some(handover),
        Some(1),
        Some(&timeutil::iso(moment + Duration::days(7))),
        Some(50),
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "task",
        "联调报名提交通知",
        "提交后要能收到邮件。",
        Some(launch),
        Some(signup),
        Some(1),
        Some(&timeutil::iso(moment + Duration::days(1))),
        Some(50),
        "doing",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        Some(&timeutil::iso(moment - Duration::minutes(40))),
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "task",
        "写满十个 FAQ",
        "优先写退款和兼容性。",
        Some(launch),
        Some(faq),
        Some(0),
        None,
        Some(90),
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "task",
        "改产品岗 JD",
        "补上协作方式那一段。",
        Some(hiring),
        Some(jd),
        Some(1),
        Some(&timeutil::iso(moment + Duration::days(2))),
        Some(25),
        "doing",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        Some(&timeutil::iso(moment - Duration::hours(1))),
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "task",
        "约周三一面",
        "先约设计方向的两位。",
        Some(hiring),
        Some(interview),
        Some(1),
        Some(&timeutil::iso(moment + Duration::days(1))),
        Some(25),
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "task",
        "定下周三个选题",
        "一条产品、一条客户、一条幕后。",
        Some(content),
        Some(topics),
        Some(0),
        Some(&timeutil::iso(moment + Duration::days(2))),
        Some(25),
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "task",
        "写第一条短视频脚本",
        "控制在 45 秒内。",
        Some(content),
        Some(script),
        Some(0),
        None,
        Some(50),
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;
    let urgent_faq = insert_item(
        &tx,
        "task",
        "补退款说明到 FAQ",
        "客服今天还在问。",
        Some(launch),
        Some(faq),
        Some(1),
        Some(&timeutil::iso(moment + Duration::hours(6))),
        Some(25),
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;
    tx.execute(
        "UPDATE items SET urgent = 1 WHERE id = ?1",
        params![urgent_faq],
    )
    .map_err(|err| err.to_string())?;

    insert_item(
        &tx,
        "waiting",
        "等客户确认报价口径",
        "",
        Some(delivery),
        None,
        None,
        None,
        None,
        "open",
        None,
        None,
        None,
        None,
        0,
        Some("客户王敏"),
        Some(&timeutil::iso(moment - Duration::hours(2))),
        None,
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "waiting",
        "等设计交首页视觉",
        "",
        Some(launch),
        None,
        None,
        None,
        None,
        "open",
        None,
        None,
        None,
        None,
        0,
        Some("设计组"),
        Some(&timeutil::iso(moment + Duration::days(1))),
        None,
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "waiting",
        "等法务回合同红线",
        "",
        Some(delivery),
        None,
        None,
        None,
        None,
        "open",
        None,
        None,
        None,
        None,
        0,
        Some("法务李姐"),
        Some(&timeutil::iso(moment + Duration::hours(8))),
        None,
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "waiting",
        "等候选人回一面时间",
        "",
        Some(hiring),
        None,
        None,
        None,
        None,
        "open",
        None,
        None,
        None,
        None,
        0,
        Some("候选人阿陈"),
        Some(&timeutil::iso(moment + Duration::days(2))),
        None,
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "waiting",
        "等财务确认开票信息",
        "",
        Some(delivery),
        None,
        None,
        None,
        None,
        "open",
        None,
        None,
        None,
        None,
        0,
        Some("财务小周"),
        Some(&timeutil::iso(moment + Duration::days(3))),
        None,
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "waiting",
        "等渠道提供投放素材尺寸",
        "",
        Some(content),
        None,
        None,
        None,
        None,
        "open",
        None,
        None,
        None,
        None,
        0,
        Some("渠道运营"),
        Some(&timeutil::iso(moment - Duration::hours(6))),
        None,
        None,
        None,
        &stamp,
    )?;

    insert_item(
        &tx,
        "todo",
        "客户说合同还要改一版，不知道归到哪条线",
        "未挂靠待办，可关联到合同盖章。",
        None,
        None,
        None,
        None,
        None,
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "todo",
        "下周三之前把报价发出去",
        "未挂靠待办，有时间但还没变成任务。",
        None,
        None,
        None,
        None,
        None,
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "todo",
        "有空问问设计稿什么时候能看",
        "可能整理成阻塞项。",
        None,
        None,
        None,
        None,
        None,
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "todo",
        "记得备份本周会议录音",
        "未挂靠。",
        None,
        None,
        None,
        None,
        None,
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "todo",
        "整理一页竞品截图",
        "未挂靠。",
        None,
        None,
        None,
        None,
        None,
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "todo",
        "更新个人周报模板",
        "未挂靠。",
        None,
        None,
        None,
        None,
        None,
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "todo",
        "报名页文案再过一遍",
        "挂在产品发布。",
        Some(launch),
        None,
        None,
        None,
        None,
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "todo",
        "把合同扫描件放进共享盘",
        "挂在客户交付。",
        Some(delivery),
        None,
        None,
        None,
        None,
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;
    insert_item(
        &tx,
        "todo",
        "列出本周可约的面试时段",
        "挂在招聘补位。",
        Some(hiring),
        None,
        None,
        None,
        None,
        "open",
        None,
        None,
        None,
        None,
        0,
        None,
        None,
        None,
        None,
        None,
        &stamp,
    )?;

    for (sub_id, body, progress, percent, kind, hours_ago) in [
        (
            quote,
            "对齐了第二轮修改点，还差价格页。",
            "doing",
            Some(40i64),
            "key",
            30i64,
        ),
        (
            quote,
            "客户口头认可结构，等书面确认。",
            "doing",
            Some(65),
            "key",
            5,
        ),
        (
            quote,
            "今天改了附页说明，准备再发一版。",
            "doing",
            Some(65),
            "work",
            1,
        ),
        (
            homepage,
            "主标题试了三版，先留短句。",
            "doing",
            Some(30),
            "key",
            26,
        ),
        (homepage, "补了价值主张段落。", "doing", Some(40), "work", 6),
        (
            signup,
            "提交接口通了，通知邮件还在测。",
            "doing",
            Some(55),
            "key",
            8,
        ),
        (
            weekly,
            "先收了产品和交付两条进展。",
            "doing",
            Some(15),
            "work",
            20,
        ),
        (
            jd,
            "产品岗职责写完，设计岗还差协作方式。",
            "doing",
            Some(70),
            "key",
            4,
        ),
        (
            topics,
            "定了「发布前一周」系列选题。",
            "doing",
            Some(50),
            "key",
            12,
        ),
    ] {
        tx.execute(
            "INSERT INTO work_logs (subproject_id, body, progress, progress_percent, kind, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![sub_id, body, progress, percent, kind, timeutil::iso(moment - Duration::hours(hours_ago))],
        )
        .map_err(|err| err.to_string())?;
    }

    for (sub_id, body, color, x, y, z) in [
        (homepage, "少承诺，多演示", "soft", 24.0, 28.0, 1),
        (homepage, "第一屏只留一句", "warm", 160.0, 70.0, 2),
        (quote, "价格页别塞太多例外", "cool", 40.0, 90.0, 1),
        (topics, "客户声音 > 功能清单", "soft", 50.0, 40.0, 1),
        (jd, "协作方式写清楚", "warm", 80.0, 55.0, 1),
    ] {
        tx.execute(
            "INSERT INTO idea_tags (subproject_id, body, color, sort_order, pos_x, pos_y, z_index, created_at)
             VALUES (?1, ?2, ?3, 0, ?4, ?5, ?6, ?7)",
            params![sub_id, body, color, x, y, z, stamp],
        )
        .map_err(|err| err.to_string())?;
    }

    let grace_end = clock(-90);
    let grace_start = clock(-120);
    let quiet_end = clock(-180);
    let quiet_start = clock(-210);
    let later_start = clock(180);
    let later_end = clock(210);
    let soft_start = clock(-20);
    let soft_end = clock(40);
    let habits = insert_project(
        &tx,
        "日常习惯",
        "按时间窗出现的周期性义务",
        "active",
        &stamp,
    )?;
    let done_daily = insert_periodic(
        &tx,
        habits,
        "晨间记录",
        every_day,
        Some("06:30"),
        Some("07:00"),
        Some(15),
        0,
        &stamp,
    )?;
    insert_periodic(
        &tx,
        habits,
        "过宽限后可以打断的检查",
        every_day,
        Some(&grace_start),
        Some(&grace_end),
        Some(20),
        1,
        &stamp,
    )?;
    insert_periodic(
        &tx,
        habits,
        "过宽限但不打断的阅读",
        every_day,
        Some(&quiet_start),
        Some(&quiet_end),
        Some(15),
        0,
        &stamp,
    )?;
    insert_periodic(
        &tx,
        habits,
        "现在这个时间窗里的伸展",
        every_day,
        Some(&soft_start),
        Some(&soft_end),
        Some(20),
        0,
        &stamp,
    )?;
    insert_periodic(
        &tx,
        habits,
        "稍晚才开始的复盘",
        every_day,
        Some(&later_start),
        Some(&later_end),
        Some(15),
        0,
        &stamp,
    )?;
    insert_periodic(
        &tx,
        habits,
        "不是今天的站会",
        &not_today,
        Some("09:00"),
        Some("09:20"),
        Some(10),
        1,
        &stamp,
    )?;
    tx.execute(
        "INSERT INTO daily_marks (item_id, day, state) VALUES (?1, ?2, 'done')",
        params![done_daily, day],
    )
    .map_err(|err| err.to_string())?;

    tx.execute("DELETE FROM today_slots WHERE day = ?1", params![day])
        .map_err(|err| err.to_string())?;
    for (position, item_id) in [(1, quote_task), (2, legal_task), (3, copy_task)] {
        tx.execute(
            "INSERT INTO today_slots (day, position, item_id) VALUES (?1, ?2, ?3)",
            params![day, position, item_id],
        )
        .map_err(|err| err.to_string())?;
    }

    let yesterday = timeutil::iso(moment - Duration::days(1));
    tx.execute(
        "INSERT INTO activity_logs (created_at, raw_text, matched_item_id, incoming_item_id, incoming_class, verdict, reason, accepted, snooze_min, match_source)
         VALUES (?1, ?2, ?3, ?4, 'must_now', 'switch', ?5, 0, 0, 'ai')",
        params![yesterday, "我先去回几封邮件", quote_task, quote_task, "建议切换到「改第三版报价」，你仍留在当前这件事。"],
    )
    .map_err(|err| err.to_string())?;
    tx.execute(
        "INSERT INTO activity_logs (created_at, raw_text, matched_item_id, incoming_item_id, incoming_class, verdict, reason, accepted, snooze_min, match_source)
         VALUES (?1, ?2, ?3, ?3, 'must_now', 'finish_slice', ?4, 0, 15, 'rules')",
        params![stamp, "再改十分钟就好", quote_task, "这一小段还没做完，先做完再看要不要换。"],
    )
    .map_err(|err| err.to_string())?;
    tx.execute(
        "INSERT INTO activity_logs (created_at, raw_text, matched_item_id, incoming_item_id, incoming_class, verdict, reason, accepted, snooze_min, match_source)
         VALUES (?1, ?2, ?3, ?3, 'must_now', 'continue', ?4, 1, 0, 'ai')",
        params![stamp, "我在改第三版报价", quote_task, "说的就是当前这一步，继续即可。"],
    )
    .map_err(|err| err.to_string())?;

    ensure_setting(&tx, "ai_base_url", "https://openrouter.ai/api/v1")?;
    ensure_setting(&tx, "ai_model", "openai/gpt-4o-mini")?;
    tx.execute(
        "INSERT INTO settings (key, value) VALUES ('demo_seeded', '1')
         ON CONFLICT(key) DO UPDATE SET value = '1'",
        [],
    )
    .map_err(|err| err.to_string())?;
    tx.commit().map_err(|err| err.to_string())?;
    Ok(())
}

pub fn clear_user_data(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        PRAGMA foreign_keys = OFF;
        DELETE FROM today_slots;
        DELETE FROM today_completions;
        DELETE FROM daily_marks;
        DELETE FROM activity_logs;
        DELETE FROM work_logs;
        DELETE FROM idea_tags;
        DELETE FROM subproject_attachments;
        DELETE FROM quota_days;
        DELETE FROM quota_configs;
        DELETE FROM reminder_state;
        DELETE FROM items;
        DELETE FROM subprojects;
        DELETE FROM projects;
        DELETE FROM settings WHERE key = 'demo_seeded';
        PRAGMA foreign_keys = ON;
        ",
    )
    .map_err(|err| err.to_string())?;
    Ok(())
}

pub fn load_demo(conn: &Connection) -> Result<(), String> {
    clear_user_data(conn)?;
    seed_demo(conn)
}
