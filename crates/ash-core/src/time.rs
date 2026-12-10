pub const MS_PER_DAY: i64 = 86_400_000;
const MIN_TZ_OFFSET_MINUTES: i32 = -720;
const MAX_TZ_OFFSET_MINUTES: i32 = 840;

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) struct UtcInstant {
    utc_seconds: i64,
    trimmed_frac: String,
}

impl UtcInstant {
    pub(crate) fn utc_date_ymd(&self) -> String {
        let day_index = self.utc_seconds.div_euclid(86_400);
        let (year, month, day) = civil_ymd_from_day_index(day_index);
        format!("{year:04}-{month:02}-{day:02}")
    }
}

/// Converts Unix day index (`days_since_epoch`, 0 = `1970-01-01`) into `(year, month, day)` in UTC.
pub fn civil_ymd_from_day_index(days_since_epoch: i64) -> (i64, u8, u8) {
    // Howard Hinnant's civil-from-days algorithm
    let z = days_since_epoch + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + i64::from(m <= 2);
    (year, m as u8, d as u8)
}

/// Formats `epoch_ms` as an RFC 3339 UTC timestamp string (`YYYY-MM-DDTHH:MM:SS.mmmZ`).
pub fn format_epoch_ms_utc(epoch_ms: i64) -> String {
    let secs = epoch_ms.div_euclid(1000);
    let millis = epoch_ms.rem_euclid(1000);
    let days = secs.div_euclid(86_400);
    let sod = secs.rem_euclid(86_400);

    let hour = sod / 3600;
    let minute = (sod % 3600) / 60;
    let second = sod % 60;
    let (year, month, day) = civil_ymd_from_day_index(days);

    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}

/// Formats `epoch_ms` into a filesystem-safe UTC stamp (`YYYYMMDDTHHMMSS_mmmZ`).
pub fn format_utc_file_stamp(epoch_ms: i64) -> String {
    let secs = epoch_ms.div_euclid(1000);
    let millis = epoch_ms.rem_euclid(1000);
    let days = secs.div_euclid(86_400);
    let sod = secs.rem_euclid(86_400);

    let hour = sod / 3600;
    let minute = (sod % 3600) / 60;
    let second = sod % 60;
    let (year, month, day) = civil_ymd_from_day_index(days);

    format!("{year:04}{month:02}{day:02}T{hour:02}{minute:02}{second:02}_{millis:03}Z")
}

/// Formats `epoch_ms` as `YYYY-MM-DD` in UTC.
pub fn utc_date_ymd(epoch_ms: i64) -> String {
    let day_index = epoch_ms.div_euclid(MS_PER_DAY);
    let (year, month, day) = civil_ymd_from_day_index(day_index);
    format!("{year:04}-{month:02}-{day:02}")
}

/// Clamps timezone offset minutes to the valid UTC-12..=UTC+14 range.
pub fn clamp_tz_offset_minutes(tz_offset_minutes: i32) -> i32 {
    tz_offset_minutes.clamp(MIN_TZ_OFFSET_MINUTES, MAX_TZ_OFFSET_MINUTES)
}

/// Returns the local calendar day index for `epoch_ms` adjusted by `tz_offset_minutes`.
pub fn local_day_index(epoch_ms: i64, tz_offset_minutes: i32) -> i64 {
    let offset_ms = i64::from(clamp_tz_offset_minutes(tz_offset_minutes)) * 60_000;
    epoch_ms.saturating_add(offset_ms).div_euclid(MS_PER_DAY)
}

/// Returns the UTC `epoch_ms` corresponding to local midnight (`00:00:00.000`) of `day_index`.
pub fn local_day_start_epoch_ms(day_index: i64, tz_offset_minutes: i32) -> i64 {
    let offset_ms = i64::from(clamp_tz_offset_minutes(tz_offset_minutes)) * 60_000;
    day_index.saturating_mul(MS_PER_DAY).saturating_sub(offset_ms)
}

/// Returns Monday-based weekday (`0 = Monday .. 6 = Sunday`) for `day_index` (`1970-01-01` = Thursday `3`).
pub fn weekday_mon0_from_day_index(day_index: i64) -> u8 {
    (day_index + 3).rem_euclid(7) as u8
}

pub(crate) fn parse_rfc3339_utc(s: &str) -> Option<UtcInstant> {
    // Expected: YYYY-MM-DDTHH:MM:SS(.digits)?(Z|[+-]HH:MM)
    let b = s.as_bytes();
    if b.len() < 20 {
        return None;
    }
    if b[4] != b'-' || b[7] != b'-' || b[10] != b'T' || b[13] != b':' || b[16] != b':' {
        return None;
    }
    let year: i64 = parse_fixed_digits(&b[0..4])?;
    let month: u8 = parse_fixed_digits(&b[5..7])? as u8;
    let day: u8 = parse_fixed_digits(&b[8..10])? as u8;
    let hour: i64 = parse_fixed_digits(&b[11..13])?;
    let minute: i64 = parse_fixed_digits(&b[14..16])?;
    let second: i64 = parse_fixed_digits(&b[17..19])?;

    if !(1..=12).contains(&month) {
        return None;
    }
    let max_day = days_in_month(year, month);
    if day < 1 || day > max_day || hour > 23 || minute > 59 || second > 59 {
        return None;
    }

    let mut pos = 19;
    let mut trimmed_frac = String::new();
    if b.get(pos) == Some(&b'.') {
        pos += 1;
        let frac_start = pos;
        while b.get(pos).is_some_and(u8::is_ascii_digit) {
            pos += 1;
        }
        if pos == frac_start {
            return None;
        }
        let frac_str = std::str::from_utf8(&b[frac_start..pos]).ok()?;
        trimmed_frac = frac_str.trim_end_matches('0').to_owned();
    }

    let offset_seconds: i64 = match b.get(pos) {
        Some(&b'Z') => {
            pos += 1;
            0
        }
        Some(&b'+') | Some(&b'-') => {
            let sign = if b[pos] == b'+' { 1 } else { -1 };
            pos += 1;
            if b.len() != pos + 5 || b[pos + 2] != b':' {
                return None;
            }
            let off_h = parse_fixed_digits(&b[pos..pos + 2])?;
            let off_m = parse_fixed_digits(&b[pos + 3..pos + 5])?;
            if off_h > 23 || off_m > 59 {
                return None;
            }
            pos += 5;
            sign * (off_h * 3600 + off_m * 60)
        }
        _ => return None,
    };

    if pos != b.len() {
        return None;
    }

    let days = days_from_civil(year, i64::from(month), i64::from(day));
    let utc_seconds = days * 86_400 + hour * 3600 + minute * 60 + second - offset_seconds;

    Some(UtcInstant {
        utc_seconds,
        trimmed_frac,
    })
}

fn parse_fixed_digits(slice: &[u8]) -> Option<i64> {
    if slice.is_empty() || !slice.iter().all(u8::is_ascii_digit) {
        return None;
    }
    std::str::from_utf8(slice).ok()?.parse::<i64>().ok()
}

fn is_leap_year(year: i64) -> bool {
    (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
}

fn days_in_month(year: i64, month: u8) -> u8 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if is_leap_year(year) {
                29
            } else {
                28
            }
        }
        _ => 0,
    }
}

fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_orders_mixed_rfc3339_offsets_and_fractional_seconds() {
        let t_base = parse_rfc3339_utc("2026-12-09T16:31:45Z").unwrap();
        let t_zero_frac = parse_rfc3339_utc("2026-12-09T16:31:45.000Z").unwrap();
        let t_half = parse_rfc3339_utc("2026-12-09T16:31:45.500Z").unwrap();
        let t_late_frac = parse_rfc3339_utc("2026-12-09T16:31:45.999Z").unwrap();
        let t_plus7_earlier = parse_rfc3339_utc("2026-12-09T23:31:44.999+07:00").unwrap();
        let t_plus7_equal = parse_rfc3339_utc("2026-12-09T23:31:45.5+07:00").unwrap();
        let t_minus5_later = parse_rfc3339_utc("2026-12-09T11:31:46-05:00").unwrap();

        assert_eq!(t_base, t_zero_frac);
        assert_eq!(t_half, t_plus7_equal);
        assert!(t_plus7_earlier < t_base);
        assert!(t_base < t_half);
        assert!(t_half < t_late_frac);
        assert!(t_late_frac < t_minus5_later);
        assert_eq!(t_base.utc_date_ymd(), "2026-12-09");
        assert_eq!(
            parse_rfc3339_utc("2026-12-10T01:00:00+07:00")
                .unwrap()
                .utc_date_ymd(),
            "2026-12-09"
        );
    }

    #[test]
    fn formats_epoch_ms_to_utc_rfc3339_and_file_stamp() {
        assert_eq!(format_epoch_ms_utc(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(format_utc_file_stamp(0), "19700101T000000_000Z");
        assert_eq!(utc_date_ymd(0), "1970-01-01");
        assert_eq!(
            format_epoch_ms_utc(1_893_456_000_123),
            "2030-01-01T00:00:00.123Z"
        );
        assert_eq!(
            format_utc_file_stamp(1_893_456_000_123),
            "20300101T000000_123Z"
        );
    }

    #[test]
    fn handles_local_day_index_boundaries_and_weekdays_for_utc_plus_7() {
        // 2026-12-10T16:59:59.999Z -> 2026-12-10 23:59:59.999 in UTC+7 (+420m)
        // 2026-12-10 is Thursday -> weekday_mon0 = 3
        let days_2026_12_10 = days_from_civil(2026, 12, 10);
        assert_eq!(weekday_mon0_from_day_index(0), 3); // 1970-01-01 was Thursday
        assert_eq!(weekday_mon0_from_day_index(days_2026_12_10), 3);
        assert_eq!(weekday_mon0_from_day_index(days_2026_12_10 + 3), 6); // Sunday
        assert_eq!(weekday_mon0_from_day_index(days_2026_12_10 + 4), 0); // Monday

        let dec10_utc_1659 = days_2026_12_10 * MS_PER_DAY + (17 * 3600 * 1000) - 1;
        let dec10_utc_1700 = days_2026_12_10 * MS_PER_DAY + (17 * 3600 * 1000);

        assert_eq!(local_day_index(dec10_utc_1659, 420), days_2026_12_10);
        assert_eq!(local_day_index(dec10_utc_1700, 420), days_2026_12_10 + 1);
        assert_eq!(
            local_day_start_epoch_ms(days_2026_12_10 + 1, 420),
            dec10_utc_1700
        );
    }

    #[test]
    fn rejects_invalid_rfc3339_strings() {
        for bad in [
            "",
            "2026-12-09",
            "2026-12-09T16:31:45",
            "2026-12-09 16:31:45Z",
            "2026-12-09T16:31:45.Z",
            "2026-02-29T00:00:00Z",
            "2026-12-09T24:00:00Z",
            "2026-12-09T16:31:45+24:00",
            " 2026-12-09T16:31:45Z",
        ] {
            assert!(parse_rfc3339_utc(bad).is_none(), "should reject {bad:?}");
        }
    }
}
