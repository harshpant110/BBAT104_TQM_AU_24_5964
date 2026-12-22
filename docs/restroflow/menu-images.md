# Menu Image Specification & Attribution

Every active RestroFlow menu dish image stored in `/data/uploads/` is normalized to an exact **1:1 WebP** pair via [`scripts/restroflow/normalize-menu-images.mjs`](../../scripts/restroflow/normalize-menu-images.mjs):

- **Main image:** `800×800` WebP (`quality: 84`, `effort: 5`, average ~80 KB)
- **Thumbnail (`-thumb.webp`):** `400×400` WebP (`quality: 82`, `effort: 5`, average ~27 KB)
- **Display component:** [`apps/web/components/menu/menu-item-image.tsx`](../../apps/web/components/menu/menu-item-image.tsx) preserves `object-contain` inside fixed square containers so normalized 1:1 photos fill edge-to-edge without distortion or letterboxing, while future arbitrary-aspect uploads remain safely uncropped.

## Wikimedia Commons CC-Licensed Replacements (7 dishes)

| Dish | Wikimedia Commons File | Author | License |
| --- | --- | --- | --- |
| Dum Aloo Kashmiri | `File:Dum Aloo - Indian Sabji.JPG` | Zeel Patel | CC BY-SA 4.0 |
| Kadai Paneer | `File:Kadai Paneer With Gravy.jpg` | Monali.mishra | CC BY-SA 4.0 |
| Mushroom Matar Masala | `File:Mushroom Butter Masala (15914329462).jpg` | Yummy O Yummy | CC BY 2.0 |
| Rajma Masala | `File:Rajma Masala (32081557778).jpg` | Gaurav Nemade | CC BY-SA 2.0 |
| Mutton Dum Biryani | `File:Lamb Biryani.jpg` | AKSHRAJJODHA | CC BY-SA 4.0 |
| Filter Coffee | `File:GKN Filter Coffee DSC 1038.JPG` | Pranchiyettan | CC BY-SA 2.5 IN |
| Masala Chai | `File:Kulhad Chai 3.jpg` | Gannu03 | CC BY-SA 4.0 |

The other 12 replacements were generated as original 1:1 editorial food photographs (`Lemon Coriander Soup`, `Murgh Yakhni Shorba`, `Dahi ke Kebab`, `Paneer Tikka`, `Tandoori Mushroom`, `Tandoori Chicken (half)`, `Tandoori Chicken Wings`, `Goan Fish Curry`, `Veg Dum Biryani`, `Garlic Naan`, `Tandoori Roti`, `Kesar Pista Kulfi`), and the remaining 35 existing dish photographs were normalized seamlessly edge-to-edge to exact `800×800` / `400×400` WebP (with right-edge black-bar trim on `Fresh Lime Soda` and targeted full-bleed framing offsets so bowls and bottles remain centered without blur bands or letterboxing).
