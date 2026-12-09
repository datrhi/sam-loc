use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::cell::RefCell;
#[derive(Clone, Serialize, Deserialize, Debug, Default)]
pub struct Rules {
    pub instant: bool,
    pub obligation: bool,
}
#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct State {
    pub hands: Vec<Vec<u8>>,
    pub scores: Vec<i32>,
    pub delta: Vec<i32>,
    pub turn: usize,
    pub lead: usize,
    pub board: Vec<u8>,
    pub passed: Vec<bool>,
    pub played: Vec<bool>,
    pub bids: Vec<Option<bool>>,
    pub phase: String,
    pub sam: Option<usize>,
    pub winner: Option<usize>,
    pub rules: Rules,
    pub revision: u32,
    pub history: Vec<u8>,
    pub message: String,
    pub details: Vec<String>,
    pub liable: Option<usize>,
}
fn rank(c: u8) -> u8 {
    c / 4 + 3
}
fn classify(cs: &[u8]) -> Option<(u8, usize, u8)> {
    if cs.is_empty() || cs.iter().any(|c| *c >= 52) {
        return None;
    }
    let mut ids = cs.to_vec();
    ids.sort();
    ids.dedup();
    if ids.len() != cs.len() {
        return None;
    }
    let mut v: Vec<u8> = cs.iter().map(|c| rank(*c)).collect();
    v.sort();
    let n = v.len();
    let hi = *v.last()?;
    if n <= 4 && v[0] == hi {
        return Some((n as u8, n, hi));
    }
    if n >= 3 && hi < 15 && v.windows(2).all(|w| w[1] == w[0] + 1) {
        return Some((5, n, hi));
    }
    None
}
fn beats(cs: &[u8], board: &[u8]) -> bool {
    let Some(a) = classify(cs) else {
        return false;
    };
    if board.is_empty() {
        return true;
    }
    let Some(b) = classify(board) else {
        return false;
    };
    (a.0 == 4 && b.0 == 1 && b.2 == 15) || (a.0 == b.0 && a.1 == b.1 && a.2 > b.2)
}
fn legal(hand: &[u8], board: &[u8]) -> Vec<Vec<u8>> {
    let mut out = vec![];
    if hand.len() > 10 {
        return out;
    }
    for m in 1..(1usize << hand.len()) {
        let cs: Vec<u8> = hand
            .iter()
            .enumerate()
            .filter(|(i, _)| m & (1 << i) != 0)
            .map(|(_, c)| *c)
            .collect();
        if beats(&cs, board) {
            out.push(cs);
        }
    }
    out
}
fn random(seed: &mut u64) -> u64 {
    *seed = seed
        .wrapping_mul(6364136223846793005)
        .wrapping_add(1442695040888963407);
    *seed
}
fn shuffle(mut cards: Vec<u8>, seed: &mut u64) -> Vec<u8> {
    for i in (1..cards.len()).rev() {
        let j = random(seed) as usize % (i + 1);
        cards.swap(i, j);
    }
    cards
}
fn transfer(s: &mut State, from: usize, to: usize, amount: i32) {
    s.scores[from] -= amount;
    s.scores[to] += amount;
    s.delta[from] -= amount;
    s.delta[to] += amount;
}
fn settle(s: &mut State, w: usize, label: &str, flat: i32, payer: Option<usize>) {
    for i in 0..s.hands.len() {
        if i == w {
            continue;
        }
        let cost = if flat > 0 {
            flat
        } else {
            s.hands[i].len() as i32
                + 5 * s.hands[i].iter().filter(|c| rank(**c) == 15).count() as i32
                + if !s.played[i] { 5 } else { 0 }
        };
        transfer(s, payer.unwrap_or(i), w, cost);
        s.details.push(format!(
            "Ghế {}: {} điểm{}",
            i + 1,
            cost,
            if payer.is_some() { " (đền)" } else { "" }
        ));
    }
    s.phase = "finished".into();
    s.winner = Some(w);
    s.message = label.into();
}
fn instant(cs: &[u8]) -> bool {
    let mut cnt = [0; 13];
    for c in cs {
        cnt[(c / 4) as usize] += 1;
    }
    cnt[12] == 4
        || cnt.iter().filter(|n| **n >= 3).count() >= 3
        || cnt.iter().map(|c| c / 2).sum::<u8>() == 5
        || cs.iter().all(|c| c % 4 < 2)
        || cs.iter().all(|c| c % 4 >= 2)
        || classify(cs).is_some_and(|a| a.0 == 5)
}
fn new_game(
    n: usize,
    mut seed: u64,
    rules: Rules,
    scores: Option<Vec<i32>>,
    first: usize,
) -> Result<State, String> {
    if !(2..=5).contains(&n) {
        return Err("Cần 2–5 người".into());
    }
    let deck = shuffle((0..52).collect(), &mut seed);
    let mut s = State {
        hands: (0..n)
            .map(|i| {
                let mut h = deck[i * 10..i * 10 + 10].to_vec();
                h.sort();
                h
            })
            .collect(),
        scores: scores.filter(|v| v.len() == n).unwrap_or(vec![0; n]),
        delta: vec![0; n],
        turn: first % n,
        lead: first % n,
        board: vec![],
        passed: vec![false; n],
        played: vec![false; n],
        bids: vec![None; n],
        phase: "bidding".into(),
        sam: None,
        winner: None,
        rules,
        revision: 0,
        history: vec![],
        message: "Chọn Báo Sâm hoặc Chơi thường".into(),
        details: vec![],
        liable: None,
    };
    if s.rules.instant {
        if let Some(w) = (0..n)
            .map(|i| (first + i) % n)
            .find(|i| instant(&s.hands[*i]))
        {
            settle(&mut s, w, "Ăn trắng", 20, None);
        }
    }
    Ok(s)
}
fn action(mut s: State, p: usize, kind: &str, cards: Vec<u8>, bid: bool) -> Result<State, String> {
    let n = s.hands.len();
    if p >= n {
        return Err("Ghế không hợp lệ".into());
    }
    if kind == "bid" {
        if s.phase != "bidding" || s.bids[p].is_some() {
            return Err("Đã hết thời gian Báo Sâm".into());
        }
        s.bids[p] = Some(bid);
        if s.bids.iter().all(Option::is_some) {
            s.sam = (0..n)
                .map(|i| (s.turn + i) % n)
                .find(|i| s.bids[*i] == Some(true));
            if let Some(a) = s.sam {
                s.turn = a;
                s.lead = a;
            }
            s.phase = "playing".into();
            s.message = "Bắt đầu ván bài".into();
        }
    } else {
        if s.phase != "playing" || s.turn != p {
            return Err("Chưa đến lượt của bạn".into());
        }
        let mut cs = cards;
        let mut k = kind;
        if kind == "timeout" {
            if s.board.is_empty() {
                cs = vec![*s.hands[p].iter().min().ok_or("Không có bài")?];
                k = "play";
            } else {
                k = "pass";
            }
        }
        match k {
            "pass" => {
                if s.board.is_empty() {
                    return Err("Cần đánh bài để dẫn vòng mới".into());
                }
                s.passed[p] = true;
                s.liable = None;
                s.message = format!("Ghế {} bỏ lượt", p + 1);
            }
            "play" => {
                let mut u = cs.clone();
                u.sort();
                u.dedup();
                if u.len() != cs.len()
                    || !cs.iter().all(|c| s.hands[p].contains(c))
                    || !beats(&cs, &s.board)
                {
                    return Err("Bộ bài không hợp lệ hoặc không chặn được".into());
                }
                let liable = s.liable.take();
                let obligation = s.rules.obligation
                    && cs.len() == 1
                    && rank(cs[0]) < s.hands[p].iter().map(|c| rank(*c)).max().unwrap_or(0)
                    && s.hands[(p + 1) % n].len() == 1;
                if classify(&cs).unwrap().0 == 4
                    && classify(&s.board).is_some_and(|b| b.0 == 4 || (b.0 == 1 && b.2 == 15))
                {
                    let old = s.lead;
                    transfer(&mut s, old, p, 15);
                    s.details
                        .push(format!("Ghế {} chặt ghế {}: 15 điểm", p + 1, old + 1));
                }
                s.hands[p].retain(|c| !cs.contains(c));
                s.played[p] = true;
                s.history.extend(&cs);
                s.board = cs.clone();
                s.lead = p;
                s.liable = if obligation { Some(p) } else { None };
                s.message = format!("Ghế {} vừa đánh", p + 1);
                if let Some(a) = s.sam {
                    if a != p {
                        settle(&mut s, p, "Bắt Sâm", 20, Some(a));
                        s.revision += 1;
                        return Ok(s);
                    }
                }
                if s.hands[p].is_empty() {
                    if cs.iter().any(|c| rank(*c) == 15) {
                        for i in 0..n {
                            if i != p {
                                transfer(&mut s, p, i, 15);
                            }
                        }
                        s.phase = "finished".into();
                        s.winner = None;
                        s.message = "Thối 2 — về bằng lá 2".into();
                    } else {
                        let flat = if s.sam == Some(p) { 20 } else { 0 };
                        settle(
                            &mut s,
                            p,
                            if flat > 0 { "Ăn Sâm" } else { "Hết bài" },
                            flat,
                            liable,
                        );
                    }
                    s.revision += 1;
                    return Ok(s);
                }
            }
            _ => return Err("Thao tác không hợp lệ".into()),
        }
        let mut next = (p + 1) % n;
        while s.passed[next] && next != s.lead {
            next = (next + 1) % n;
        }
        if next == s.lead {
            s.turn = s.lead;
            s.board.clear();
            s.passed.fill(false);
            s.liable = None;
            s.message = "Vòng mới".into();
        } else {
            s.turn = next;
        }
    }
    s.revision += 1;
    Ok(s)
}
fn score(cs: &[u8], hand: &[u8], board: &[u8]) -> i32 {
    let rest: Vec<u8> = hand.iter().copied().filter(|c| !cs.contains(c)).collect();
    if rest.is_empty() {
        return if cs.iter().any(|c| rank(*c) == 15) {
            -10000
        } else {
            10000
        };
    }
    let mut cnt = [0; 13];
    for c in rest {
        cnt[(c / 4) as usize] += 1;
    }
    cs.len() as i32 * 24
        - cnt.iter().filter(|c| **c == 1).count() as i32 * 9
        - classify(cs).unwrap().2 as i32
        - if board.is_empty() && cs.iter().any(|c| rank(*c) == 15) {
            20
        } else {
            0
        }
}
fn simple(s: &State, level: u64, seed: &mut u64) -> Vec<u8> {
    let h = &s.hands[s.turn];
    let mut m = legal(h, &s.board);
    m.sort_by_key(|cs| -score(cs, h, &s.board));
    if m.is_empty() {
        return vec![];
    }
    let i = if level == 0 {
        random(seed) as usize % m.len().min(4)
    } else {
        0
    };
    m[i].clone()
}
fn bot(s: &State, level: u64, mut seed: u64) -> Vec<u8> {
    if level < 2 {
        return simple(s, level, &mut seed);
    }
    let p = s.turn;
    let mut choices = legal(&s.hands[p], &s.board);
    choices.sort_by_key(|c| -score(c, &s.hands[p], &s.board));
    choices.truncate(6);
    if choices.is_empty() {
        return vec![];
    }
    let unseen: Vec<u8> = (0..52)
        .filter(|c| !s.hands[p].contains(c) && !s.history.contains(c))
        .collect();
    let mut best = choices[0].clone();
    let mut max = i32::MIN;
    for cs in choices {
        let mut total = 0;
        for _ in 0..4 {
            let mut sim = s.clone();
            let pool = shuffle(unseen.clone(), &mut seed);
            let mut at = 0;
            for i in 0..sim.hands.len() {
                if i != p {
                    let count = s.hands[i].len();
                    if at + count > pool.len() {
                        return simple(s, 1, &mut seed);
                    }
                    sim.hands[i] = pool[at..at + count].to_vec();
                    at += count;
                }
            }
            sim = match action(sim, p, "play", cs.clone(), false) {
                Ok(v) => v,
                Err(_) => continue,
            };
            for _ in 0..60 {
                if sim.phase != "playing" {
                    break;
                }
                let q = sim.turn;
                let c = simple(&sim, 1, &mut seed);
                match action(
                    sim.clone(),
                    q,
                    if c.is_empty() { "pass" } else { "play" },
                    c,
                    false,
                ) {
                    Ok(v) => sim = v,
                    Err(_) => break,
                }
            }
            total += if sim.winner == Some(p) {
                1000
            } else {
                -(sim.hands[p].len() as i32) * 20
            };
        }
        total += score(&cs, &s.hands[p], &s.board);
        if total > max {
            max = total;
            best = cs;
        }
    }
    best
}
pub fn dispatch(v: Value) -> Result<Value, String> {
    let state = || {
        serde_json::from_value::<State>(v["state"].clone())
            .map_err(|_| "Trạng thái không hợp lệ".to_string())
    };
    let cards = || serde_json::from_value::<Vec<u8>>(v["cards"].clone()).unwrap_or_default();
    match v["cmd"].as_str().unwrap_or("") {
        "new" => Ok(json!(new_game(
            v["players"].as_u64().unwrap_or(4) as usize,
            v["seed"].as_u64().unwrap_or(1),
            serde_json::from_value(v["rules"].clone()).unwrap_or_default(),
            serde_json::from_value(v["scores"].clone()).ok(),
            v["first"].as_u64().unwrap_or(0) as usize
        )?)),
        "action" => Ok(json!(action(
            state()?,
            v["player"].as_u64().unwrap_or(99) as usize,
            v["kind"].as_str().unwrap_or(""),
            cards(),
            v["bid"].as_bool().unwrap_or(false)
        )?)),
        "legal" => {
            let h = cards();
            if h.len() > 10 {
                return Err("Tối đa 10 lá".into());
            }
            Ok(json!(legal(
                &h,
                &serde_json::from_value::<Vec<u8>>(v["board"].clone()).unwrap_or_default()
            )))
        }
        "bot" => Ok(json!(bot(
            &state()?,
            v["level"].as_u64().unwrap_or(1),
            v["seed"].as_u64().unwrap_or(1)
        ))),
        _ => Err("Lệnh không hợp lệ".into()),
    }
}
thread_local! {static OUTPUT:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};}
#[unsafe(no_mangle)]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; n].into_boxed_slice()) as *mut u8
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn release(p: *mut u8, n: usize) {
    unsafe {
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(p, n)));
    }
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn run(p: *const u8, n: usize) -> *const u8 {
    let res = serde_json::from_slice(unsafe { std::slice::from_raw_parts(p, n) })
        .map_err(|_| "Dữ liệu không hợp lệ".into())
        .and_then(dispatch);
    let value = match res {
        Ok(v) => json!({"ok":true,"value":v}),
        Err(e) => json!({"ok":false,"error":e}),
    };
    OUTPUT.with(|o| {
        let mut b = o.borrow_mut();
        *b = serde_json::to_vec(&value).unwrap();
        b.as_ptr()
    })
}
#[unsafe(no_mangle)]
pub extern "C" fn result_len() -> usize {
    OUTPUT.with(|o| o.borrow().len())
}
#[cfg(test)]
mod tests {
    use super::*;
    fn start(n: usize) -> State {
        let mut s = new_game(n, 42, Rules::default(), None, 0).unwrap();
        for i in 0..n {
            s = action(s, i, "bid", vec![], false).unwrap();
        }
        s
    }
    #[test]
    fn five() {
        let s = start(5);
        assert_eq!(s.hands.concat().len(), 50);
        let mut h = s.hands.concat();
        h.sort();
        h.dedup();
        assert_eq!(h.len(), 50);
    }
    #[test]
    fn combinations() {
        assert!(classify(&[0, 0]).is_none());
        assert!(!beats(&[0], &[1]));
        assert!(beats(&[4], &[0]));
        assert!(classify(&[0, 4, 8]).is_some());
        assert!(classify(&[40, 44, 48]).is_none());
        assert!(beats(&[0, 1, 2, 3], &[48]));
    }
    #[test]
    fn timeout() {
        let mut s = start(3);
        for i in 0..3 {
            s = action(s, i, "timeout", vec![], false).unwrap();
        }
        assert_eq!(s.turn, 0);
        assert!(s.board.is_empty());
    }
    #[test]
    fn complete_games() {
        for n in 2..=5 {
            let mut s = start(n);
            for _ in 0..350 {
                if s.phase == "finished" {
                    break;
                }
                let p = s.turn;
                let c = simple(&s, 1, &mut 7);
                s = action(s, p, if c.is_empty() { "pass" } else { "play" }, c, false).unwrap();
            }
            assert_eq!(s.phase, "finished");
            assert_eq!(s.scores.iter().sum::<i32>(), 0);
        }
    }
    #[test]
    fn fair_bot() {
        let s = start(3);
        let mut o = s.clone();
        o.hands.swap(1, 2);
        assert_eq!(bot(&s, 2, 42), bot(&o, 2, 42));
    }
}
