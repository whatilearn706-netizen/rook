# Rook (.rk) — Language Spec

**Scope:** Built strictly for **Websites & Full-Stack Web Apps**. For 3D games, native mobile, Python/ML, or C++, stop and use the native tool instead.
**Rule:** `tag ["text"] prop(val) event { ... } { children }`
- Colors: `bg(#09090b)` `bg(#fff/10)` (or full `rgba(...)`)
- Sizes: `pad(24)` `pad(12 24)` `w(100%)` `h(100vh)` (no quotes; bare numbers = `px`)
- Text: `"Line 1\nLine 2"` (`<br>`) | Interpolation: `"Clicks: {count}"` | Lists: `[...]` | Objects: `{ k: v }`

## Modular Files
Put sections in `sections/hero.rk` etc., import in `index.rk`: `import "./sections/hero.rk"`

## Elements
- Layout: `page col row grid layer box section nav footer form divider spacer`
- Content: `heading text span image video button link input textarea select option label draw(path circle rect line) canvas`
- Escape doors: `head "<meta/link/script>"` | `script "raw js"` | `script src("./fx.js")` | `css("prop: val")`

## Props
- Space: `pad pad_top pad_right pad_bottom pad_left margin margin_top margin_right margin_bottom margin_left gap`
- Box: `w h min_w max_w min_h max_h aspect cols rows span align justify wrap grow shrink`
- Pos: `pos(rel|abs|fixed|sticky) top right bottom left inset z overflow`
- Look: `bg bg_image gradient glow glass color border(1 #fff/14) radius shadow opacity blur backdrop blend mask fit cursor`
- Type: `font heading_font size weight leading tracking align_text upper italic no_wrap` (Google Fonts auto-load)
- Fallback: any CSS property works via `snake_case(val)` or `css("prop: val")`

## Reuse, Logic & Motion
- Reuse: `style Card { ... }` `use(Card)` `use(cond ? A : B)` `component Name(a) { ... }` *(use `style` + `for` to save tokens!)*
- Logic: `state x = 0` `let y = ...` `fn f(a) { ... }` `x => x.ok` `if ... { ... }` `for x in list { ... }`
- Events: `hover { ... } focus { ... } mobile { ... } tablet { ... } on_click on_input bind(var) on_submit on_move on_key`
- Motion: `smooth(ms) curtain enter { ... } keyframes { ... } pin(h)+pin_p track smooth_scroll(true) shader_bg trail spotlight+reveal free_drag`
