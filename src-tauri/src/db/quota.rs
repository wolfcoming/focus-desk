//! 份量（每日配额）的读写与历史。

use super::*;

fn clamp_quota_target(target: i64) -> i64 {
    target.clamp(1, QUOTA_TARGET_MAX)
}

fn clamp_quota_count(count: i64) -> i64 {
    count.clamp(0, QUOTA_COUNT_MAX)
}

fn ensure_quota_config(conn: &Connection, subproject_id: i64) -> Result<(i64, String), String> {
    let _ = get_subproject(conn, subproject_id)?;
    let existing: Option<(i64, String)> = conn
        .query_row(
            "SELECT target, unit FROM quota_configs WHERE subproject_id = ?1",
            params![subproject_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|err| err.to_string())?;
    if let Some((target, unit)) = existing {
        return Ok((clamp_quota_target(target), unit));
    }
    let stamp = timeutil::now_iso();
    conn.execute(
        "INSERT INTO quota_configs (subproject_id, target, unit, updated_at) VALUES (?1, ?2, '', ?3)",
        params![subproject_id, QUOTA_TARGET_DEFAULT, stamp],
    )
    .map_err(|err| err.to_string())?;
    Ok((QUOTA_TARGET_DEFAULT, String::new()))
}

fn quota_day_count(conn: &Connection, subproject_id: i64, day: &str) -> Result<i64, String> {
    conn.query_row(
        "SELECT count FROM quota_days WHERE subproject_id = ?1 AND day = ?2",
        params![subproject_id, day],
        |row| row.get(0),
    )
    .optional()
    .map_err(|err| err.to_string())
    .map(|value| value.unwrap_or(0))
}

fn build_quota_history(
    conn: &Connection,
    subproject_id: i64,
    today: &str,
) -> Result<Vec<QuotaDay>, String> {
    let today_date =
        chrono::NaiveDate::parse_from_str(today, "%Y-%m-%d").map_err(|_| "日期无效".to_string())?;
    let start = today_date - Duration::days(QUOTA_HISTORY_DAYS - 1);
    let mut counts = std::collections::HashMap::<String, i64>::new();
    let mut stmt = conn
        .prepare(
            "SELECT day, count FROM quota_days
             WHERE subproject_id = ?1 AND day >= ?2 AND day <= ?3",
        )
        .map_err(|err| err.to_string())?;
    let rows = stmt
        .query_map(
            params![subproject_id, start.format("%Y-%m-%d").to_string(), today],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)),
        )
        .map_err(|err| err.to_string())?;
    for row in rows {
        let (day, count) = row.map_err(|err| err.to_string())?;
        counts.insert(day, count);
    }
    let mut history = Vec::with_capacity(QUOTA_HISTORY_DAYS as usize);
    let mut cursor = start;
    while cursor <= today_date {
        let day = cursor.format("%Y-%m-%d").to_string();
        history.push(QuotaDay {
            count: *counts.get(&day).unwrap_or(&0),
            day: day.clone(),
        });
        cursor += Duration::days(1);
    }
    Ok(history)
}

pub fn get_quota(conn: &Connection, subproject_id: i64) -> Result<QuotaView, String> {
    let (target, unit) = ensure_quota_config(conn, subproject_id)?;
    let today = timeutil::today_key(now());
    let today_count = quota_day_count(conn, subproject_id, &today)?;
    let history = build_quota_history(conn, subproject_id, &today)?;
    Ok(QuotaView {
        subproject_id,
        target,
        unit,
        today,
        today_count,
        history,
    })
}

/// All recorded quota days for a subtask, newest first (skips empty days).
pub fn list_quota_days(conn: &Connection, subproject_id: i64) -> Result<Vec<QuotaDay>, String> {
    let _ = get_subproject(conn, subproject_id)?;
    let mut stmt = conn
        .prepare(
            "SELECT day, count FROM quota_days
             WHERE subproject_id = ?1 AND count > 0
             ORDER BY day DESC",
        )
        .map_err(|err| err.to_string())?;
    let rows = stmt
        .query_map(params![subproject_id], |row| {
            Ok(QuotaDay {
                day: row.get(0)?,
                count: row.get(1)?,
            })
        })
        .map_err(|err| err.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|err| err.to_string())
}

pub fn set_quota_config(
    conn: &Connection,
    subproject_id: i64,
    target: i64,
    unit: &str,
) -> Result<QuotaView, String> {
    let _ = get_subproject(conn, subproject_id)?;
    let target = clamp_quota_target(target);
    let unit = unit.trim();
    if unit.chars().count() > 8 {
        return Err("单位太长了，最多 8 个字".into());
    }
    let stamp = timeutil::now_iso();
    conn.execute(
        "INSERT INTO quota_configs (subproject_id, target, unit, updated_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(subproject_id) DO UPDATE SET target = excluded.target, unit = excluded.unit, updated_at = excluded.updated_at",
        params![subproject_id, target, unit, stamp],
    )
    .map_err(|err| err.to_string())?;
    get_quota(conn, subproject_id)
}

pub fn set_quota_day_count(
    conn: &Connection,
    subproject_id: i64,
    day: &str,
    count: i64,
) -> Result<QuotaView, String> {
    let _ = ensure_quota_config(conn, subproject_id)?;
    let day = day.trim();
    if chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").is_err() {
        return Err("日期无效".into());
    }
    let count = clamp_quota_count(count);
    let stamp = timeutil::now_iso();
    let sub_client = sync_client_id(conn, "subprojects", subproject_id)?;
    let day_client = format!("quota_day:{sub_client}:{day}");
    if count == 0 {
        sync_record_tombstone(conn, "quota_days", &day_client, &stamp)?;
        conn.execute(
            "DELETE FROM quota_days WHERE subproject_id = ?1 AND day = ?2",
            params![subproject_id, day],
        )
        .map_err(|err| err.to_string())?;
    } else {
        sync_clear_tombstone(conn, "quota_days", &day_client)?;
        conn.execute(
            "INSERT INTO quota_days (subproject_id, day, count, updated_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(subproject_id, day) DO UPDATE SET count = excluded.count, updated_at = excluded.updated_at",
            params![subproject_id, day, count, stamp],
        )
        .map_err(|err| err.to_string())?;
    }
    get_quota(conn, subproject_id)
}
