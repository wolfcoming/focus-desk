use serde::Serialize;

/// 提醒的打断级别：决定它有多急、能否插队、以及何时允许打断当前工作。
///
/// 这里只保留调度需要的分类与优先级；早期“判断当前在做什么”的裁决引擎
/// 没有对应界面入口，已移除。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum InterruptClass {
    MustNow,
    Today,
    DailySoft,
    DailyGrace,
    DailyGraceQuiet,
    Stall,
}

pub fn class_name(class: InterruptClass) -> &'static str {
    match class {
        InterruptClass::MustNow => "must_now",
        InterruptClass::Today => "today",
        InterruptClass::DailySoft => "daily_soft",
        InterruptClass::DailyGrace => "daily_grace",
        InterruptClass::DailyGraceQuiet => "daily_grace_quiet",
        InterruptClass::Stall => "stall",
    }
}

pub fn parse_class(value: &str) -> Option<InterruptClass> {
    Some(match value {
        "must_now" => InterruptClass::MustNow,
        "today" => InterruptClass::Today,
        "daily_soft" => InterruptClass::DailySoft,
        "daily_grace" => InterruptClass::DailyGrace,
        "daily_grace_quiet" => InterruptClass::DailyGraceQuiet,
        "stall" => InterruptClass::Stall,
        _ => return None,
    })
}

pub fn priority(class: InterruptClass) -> u8 {
    match class {
        InterruptClass::MustNow => 100,
        InterruptClass::DailyGrace => 80,
        InterruptClass::Today => 60,
        InterruptClass::DailyGraceQuiet => 40,
        InterruptClass::DailySoft => 20,
        InterruptClass::Stall => 10,
    }
}
