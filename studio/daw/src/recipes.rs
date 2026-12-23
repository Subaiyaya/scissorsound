// SPDX-License-Identifier: AGPL-3.0-only
//! 數值使用 ct_param 的實際單位。沒列出的控制項由插槽從各核心讀取預設值。
pub const NAMES: [&str; 3] = ["乾淨自然", "流行明亮", "在家錄音補救"];

// 對應 bridge.cpp 的 cook_api 表。0 是測試專用增益。
const ESS: u32 = 1;
const RIDE: u32 = 2;
const GLUE: u32 = 3;
const PUSH: u32 = 4;
const CLICK: u32 = 5;
const ROOM: u32 = 6;
const EQ: u32 = 7;
const SPACE: u32 = 8;

type Settings = (u32, Vec<(usize, f32)>);

fn ride(target: f32, range: f32, speed: f32, floor: f32) -> Settings {
    (RIDE, vec![(0, target), (1, range), (2, speed), (3, floor)])
}
fn ess(limit: f32, sensitivity: f32) -> Settings {
    (ESS, vec![(0, limit), (1, sensitivity)])
}

// EQ 第一段低切。第二、三段各隔七個控制項，形狀 0 峰值、2 高架、3 高通。
fn eq(cut: f32, body: f32, air: f32) -> Settings {
    let mut p = vec![(0, 1.), (1, cut), (3, 0.71), (6, 3.)];
    if body != 0. {
        p.extend([(7, 1.), (8, 310.), (9, body), (10, 0.9)]);
    }
    if air != 0. {
        p.extend([(14, 1.), (15, 7500.), (16, air), (17, 0.7), (20, 2.)]);
    }
    (EQ, p)
}

/// 選單編號 × 3，加上 0 人聲、1 由人聲觸發的伴奏、2 主輸出。
/// 各段獨立插入，保留逐段旁通、調整與排序。宣告未知的組合時不插入效果。
pub fn recipe(kind: usize) -> Vec<Settings> {
    let style = kind / 3;
    if style >= NAMES.len() {
        return Vec::new();
    }
    match kind % 3 {
        // 伴奏關閉自動補償。小比例平行壓縮，空拍不抬高底噪。
        1 => vec![(
            GLUE,
            vec![
                (0, 30.),
                (1, [50., 62., 50.][style]),
                (2, -30.),
                (3, 2.),
                (4, 14.),
                (5, 190.),
                (6, 0.),
            ],
        )],
        // 只做峰值保護和少量推入。整曲響度交給匯出的二次量測。
        2 => vec![(PUSH, vec![(0, [0., 1.5, 0.][style]), (1, -1.2), (2, 150.)])],
        _ => match style {
            0 => vec![eq(55., 0., 0.), ride(-21., 2., 350., -48.), ess(3., 36.)],
            1 => vec![
                eq(65., -0.7, 1.4),
                ride(-19., 3.5, 240., -46.),
                (
                    GLUE,
                    vec![
                        (0, 35.),
                        (1, 75.),
                        (2, -23.),
                        (3, 2.),
                        (4, 22.),
                        (5, 130.),
                        (6, 30.),
                    ],
                ),
                ess(4.5, 50.),
                (
                    SPACE,
                    vec![(0, 34.), (1, 1.25), (2, 7.), (3, 56.), (4, 190.), (5, 36.)],
                ),
            ],
            // 先清理噴麥和房間反射，再調整音量。提高偵測門檻以免帶起房間底噪。
            _ => vec![
                (CLICK, vec![(0, 48.), (1, 42.), (2, 50.)]),
                (ROOM, vec![(0, 34.), (1, 90.)]),
                eq(72., -1.1, 0.),
                ride(-21., 2.5, 310., -41.),
                ess(3.5, 42.),
            ],
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn order_and_roles() {
        for (style, ids) in [
            vec![EQ, RIDE, ESS],
            vec![EQ, RIDE, GLUE, ESS, SPACE],
            vec![CLICK, ROOM, EQ, RIDE, ESS],
        ]
        .iter()
        .enumerate()
        {
            let chain = |role: usize| {
                recipe(style * 3 + role)
                    .into_iter()
                    .map(|s| s.0)
                    .collect::<Vec<_>>()
            };
            assert_eq!(&chain(0), ids);
            assert_eq!(chain(1), [GLUE]);
            assert_eq!(chain(2), [PUSH]);
        }
        assert!(recipe(3 * NAMES.len()).is_empty());
        assert!(recipe(usize::MAX).is_empty());
    }
}
