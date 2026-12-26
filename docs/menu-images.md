# Menu Images — Architecture, Sources & Licences

Curated, genuine food photographs for **The Saffron Table** demo menu in RestroFlow.

## Storage architecture

- **Format:** Optimized 1:1 square WebP (`800×800` full-size at quality 80, plus `320×320` thumbnail at quality 78) with all EXIF/GPS metadata stripped.
- **Location:** Committed as static assets under `server/service/static/menu/` with 8-character SHA-256 content hashes in filenames so WhiteNoise serves them with immutable cache headers (`Cache-Control: public, max-age=31536000, immutable`) in production and seamlessly in development.
- **Database footprint:** **Zero image binaries added to PostgreSQL for the curated menu.** `Dish.photo_asset` stores only a short slug (e.g. `paneer-tikka`), resolved through `server/service/menu_photos.json`. Existing runtime upload storage (`service.Photo` used by `SitePhoto`, `stock.Entry`, and Manager-uploaded dish photo replacements) is preserved untouched for backwards compatibility and single-file backup/restore.
- **Assignment command:** `python manage.py assign_menu_photos` (idempotent; skips dishes that already have a custom uploaded photo unless `--force` is passed).
- **Fallback:** Missing or failed images gracefully render the `UtensilsCrossed` icon in `DishPicture` (`web/src/catalogue.tsx`).
- **Bundle size:** 60 full-size images (4.80 MB) + 60 thumbnails (0.98 MB) = **5.77 MB total**.

## Coverage summary

- **Menu items inspected:** 60 (across 10 categories, including all 6 newer dishes).
- **Images added:** 60 unique, verified photographs (no duplicates, no watermarks, no assets copied from the older implementation).
- **Omitted items:** 0 — all 60 menu items have images.

## Attribution & licence register

All images below are sourced from Wikimedia Commons under commercial-use-compatible licences (`CC0`, `CC BY`, or `CC BY-SA`). No `NC` (NonCommercial) or `ND` (NoDerivatives) licences are used. Note that `CC BY-SA` photographs adapted by cropping/resizing to 1:1 WebP retain their respective Creative Commons ShareAlike notice; this applies only to those image files, not to the RestroFlow source code.

| Dish | Category | Source file | Creator | Licence | Full size | Orig. size | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Tamatar Dhaniya Shorba | Soups | [Tomato Shorba.jpg](https://commons.wikimedia.org/wiki/File:Tomato_Shorba.jpg) | Kabirsabri | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 70 KB | 3072×1728 |  |
| Murgh Yakhni Shorba | Soups | [Chicken Soup.JPG](https://commons.wikimedia.org/wiki/File:Chicken_Soup.JPG) | Miansari66 | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | 62 KB | 2816×2112 |  |
| Sweet Corn Vegetable Soup | Soups | [Veg Sweet Corn Soup1.jpg](https://commons.wikimedia.org/wiki/File:Veg_Sweet_Corn_Soup1.jpg) | Naithik Shetty | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 44 KB | 1800×4000 |  |
| Lemon Coriander Soup | Soups | [Lemon Chilli Coriander Soup - The Asian Curry House, Bangalore - Karnataka - PXL2005.jpg](https://commons.wikimedia.org/wiki/File:Lemon_Chilli_Coriander_Soup_-_The_Asian_Curry_House,_Bangalore_-_Karnataka_-_PXL2005.jpg) | Harikrishnan N | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 36 KB | 3120×4160 |  |
| Paneer Tikka | Vegetarian Starters | [Bawarchi Paneer Tikka.jpg](https://commons.wikimedia.org/wiki/File:Bawarchi_Paneer_Tikka.jpg) | SuVaM Epicure | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 78 KB | 4032×3024 |  |
| Hara Bhara Kebab | Vegetarian Starters | [Hara bhara kabab.JPG](https://commons.wikimedia.org/wiki/File:Hara_bhara_kabab.JPG) | Milanography | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 58 KB | 4608×3456 |  |
| Tandoori Mushroom | Vegetarian Starters | [Mushroom Tikka.jpg](https://commons.wikimedia.org/wiki/File:Mushroom_Tikka.jpg) | Kavaljeet Singh | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 64 KB | 3120×3120 |  |
| Dahi ke Kebab | Vegetarian Starters | [Dahi Kebab.jpg](https://commons.wikimedia.org/wiki/File:Dahi_Kebab.jpg) | Anupam Mondal | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 68 KB | 4928×3264 |  |
| Murgh Tikka | Non-Vegetarian Starters | [Chicken tikka.jpg](https://commons.wikimedia.org/wiki/File:Chicken_tikka.jpg) | Garima B26 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 42 KB | 1536×2048 |  |
| Tandoori Chicken (half) | Non-Vegetarian Starters | [Chicken Tandoori 01.jpg](https://commons.wikimedia.org/wiki/File:Chicken_Tandoori_01.jpg) | Marajozkee | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 146 KB | 4032×3024 |  |
| Chicken Seekh Kebab | Non-Vegetarian Starters | [Chicken Seekh Kabab.jpg](https://commons.wikimedia.org/wiki/File:Chicken_Seekh_Kabab.jpg) | Asif Saleh | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 40 KB | 1333×1000 |  |
| Tandoori Chicken Wings | Non-Vegetarian Starters | [Chicken Wings (7069003341).jpg](https://commons.wikimedia.org/wiki/File:Chicken_Wings_(7069003341).jpg) | Neil Conway from Oakland, USA | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0) | 51 KB | 5284×3523 |  |
| Amritsari Fish Fry | Non-Vegetarian Starters | [Amritsari Fried Fish.JPG](https://commons.wikimedia.org/wiki/File:Amritsari_Fried_Fish.JPG) | Miansari66 | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | 144 KB | 4896×3672 |  |
| Chicken Kathi Roll | Non-Vegetarian Starters | [Kathi Roll.jpg](https://commons.wikimedia.org/wiki/File:Kathi_Roll.jpg) | Amanwiki308 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 52 KB | 2448×3264 |  |
| Paneer Butter Masala | Vegetarian Mains | [Paneer butter masala 2.jpg](https://commons.wikimedia.org/wiki/File:Paneer_butter_masala_2.jpg) | Gannu03 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 70 KB | 12240×16320 |  |
| Kadai Paneer | Vegetarian Mains | [Kadai Paneer (15913018051).jpg](https://commons.wikimedia.org/wiki/File:Kadai_Paneer_(15913018051).jpg) | Yummy O Yummy | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0) | 72 KB | 3484×2319 |  |
| Subz Miloni | Vegetarian Mains | [Aloo Palak potato.jpg](https://commons.wikimedia.org/wiki/File:Aloo_Palak_potato.jpg) | CNEcija12345 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 142 KB | 3558×2928 | Depicts Aloo Palak (vegetables in spinach gravy), the closest verified CC-licensed match for Subz Miloni. |
| Malai Kofta | Vegetarian Mains | [Malai Kofta Garnished and Ready to Eat India.jpg](https://commons.wikimedia.org/wiki/File:Malai_Kofta_Garnished_and_Ready_to_Eat_India.jpg) | Divya Kudua | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0) | 115 KB | 2346×3128 |  |
| Dum Aloo Kashmiri | Vegetarian Mains | [Dum Aloo Kashmiri.jpg](https://commons.wikimedia.org/wiki/File:Dum_Aloo_Kashmiri.jpg) | Mrudit161187 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 98 KB | 3264×2448 |  |
| Mushroom Matar Masala | Vegetarian Mains | [Mushroom Masala by Dr. Raju Kasambe IMG 20190701 (7).jpg](https://commons.wikimedia.org/wiki/File:Mushroom_Masala_by_Dr._Raju_Kasambe_IMG_20190701_(7).jpg) | Dr. Raju Kasambe | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 142 KB | 4000×2250 | Depicts Indian mushroom masala in onion-tomato gravy. |
| Palak Paneer | Vegetarian Mains | [Palak Paneer at WCI 2023.jpg](https://commons.wikimedia.org/wiki/File:Palak_Paneer_at_WCI_2023.jpg) | Koshur | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 59 KB | 9000×12000 |  |
| Butter Chicken | Non-Vegetarian Mains | [Butter Chicken.jpg](https://commons.wikimedia.org/wiki/File:Butter_Chicken.jpg) | Abhinav Baruah | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 52 KB | 960×640 |  |
| Kadai Chicken | Non-Vegetarian Mains | [Kadai Chicken-NCR.jpg](https://commons.wikimedia.org/wiki/File:Kadai_Chicken-NCR.jpg) | AugustineKajur | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 101 KB | 5845×3897 |  |
| Chicken Tikka Masala | Non-Vegetarian Mains | [Chicken tikka masala.jpg](https://commons.wikimedia.org/wiki/File:Chicken_tikka_masala.jpg) | Michael Hays | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0) | 37 KB | 2592×3888 |  |
| Home-style Chicken Curry | Non-Vegetarian Mains | [Bengali Style Chicken Curry - Howrah 20230623 111648.jpg](https://commons.wikimedia.org/wiki/File:Bengali_Style_Chicken_Curry_-_Howrah_20230623_111648.jpg) | Biswarup Ganguly | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0) | 187 KB | 4160×3120 |  |
| Mutton Rogan Josh | Non-Vegetarian Mains | [Mutton Rogan Josh dish.jpg](https://commons.wikimedia.org/wiki/File:Mutton_Rogan_Josh_dish.jpg) | CNEcija12345 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 106 KB | 3036×4011 |  |
| Goan Fish Curry | Non-Vegetarian Mains | [Goan Fish Curry.jpg](https://commons.wikimedia.org/wiki/File:Goan_Fish_Curry.jpg) | Ramakrishna Reddy y | [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0) | 55 KB | 3456×2304 |  |
| Prawn Malai Curry | Non-Vegetarian Mains | [Prawn Malai Curry.jpg](https://commons.wikimedia.org/wiki/File:Prawn_Malai_Curry.jpg) | Prads2189 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 60 KB | 2448×2448 |  |
| Dal Makhani | Dal & Curries | [Dal Makhani (1).JPG](https://commons.wikimedia.org/wiki/File:Dal_Makhani_(1).JPG) | Miansari66 | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | 178 KB | 4896×3672 |  |
| Dal Tadka | Dal & Curries | [Dal Tadka.jpg](https://commons.wikimedia.org/wiki/File:Dal_Tadka.jpg) | Monali.mishra | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 71 KB | 1944×1944 |  |
| Rajma Masala | Dal & Curries | [Rajma Red Kidney Bean dish India.jpg](https://commons.wikimedia.org/wiki/File:Rajma_Red_Kidney_Bean_dish_India.jpg) | Scott Veg | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0) | 65 KB | 3618×2607 |  |
| Pindi Chole | Dal & Curries | [Pindi Chole.JPG](https://commons.wikimedia.org/wiki/File:Pindi_Chole.JPG) | Nithajay | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 95 KB | 1080×1920 |  |
| Steamed Basmati Rice | Rice & Biryani | [1723Cooked rice.jpg](https://commons.wikimedia.org/wiki/File:1723Cooked_rice.jpg) | JFVelasquez Floro | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | 45 KB | 4608×3456 |  |
| Jeera Rice | Rice & Biryani | [Jeera Rice - Indian Cumin-Flavoured Rice.jpg](https://commons.wikimedia.org/wiki/File:Jeera_Rice_-_Indian_Cumin-Flavoured_Rice.jpg) | AnsLibFan | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 66 KB | 1280×866 |  |
| Veg Dum Biryani | Rice & Biryani | [Vegetablebiryani.jpg](https://commons.wikimedia.org/wiki/File:Vegetablebiryani.jpg) | ShimaP | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | 147 KB | 4032×3024 |  |
| Chicken Dum Biryani | Rice & Biryani | [Biryani with chicken.jpg](https://commons.wikimedia.org/wiki/File:Biryani_with_chicken.jpg) | Hill93 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 137 KB | 3648×2736 |  |
| Mutton Dum Biryani | Rice & Biryani | [Lazeez Mutton Biryani.JPG](https://commons.wikimedia.org/wiki/File:Lazeez_Mutton_Biryani.JPG) | Fatimahope | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 112 KB | 3264×2448 |  |
| Tandoori Roti | Breads | [Butter Tandoori Roti.jpg](https://commons.wikimedia.org/wiki/File:Butter_Tandoori_Roti.jpg) | Subrata Ghose | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 132 KB | 3000×3537 |  |
| Butter Naan | Breads | [Butter Naan Flatbread from North India.jpg](https://commons.wikimedia.org/wiki/File:Butter_Naan_Flatbread_from_North_India.jpg) | Ravi Dwivedi | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 175 KB | 4000×3000 |  |
| Garlic Naan | Breads | [Garlic naan.jpg](https://commons.wikimedia.org/wiki/File:Garlic_naan.jpg) | Soumyasmita Mallick | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 93 KB | 2906×3582 |  |
| Lachha Paratha | Breads | [Lachchaa paratha.jpg](https://commons.wikimedia.org/wiki/File:Lachchaa_paratha.jpg) | Vinayrambal | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 58 KB | 3939×2262 |  |
| Missi Roti | Breads | [Punjabi Missi Roti.JPG](https://commons.wikimedia.org/wiki/File:Punjabi_Missi_Roti.JPG) | Miansari66 | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | 125 KB | 4896×3672 |  |
| Amritsari Kulcha | Breads | [Amritsari Kulcha.jpg](https://commons.wikimedia.org/wiki/File:Amritsari_Kulcha.jpg) | Vivekvaid | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 79 KB | 2560×1920 |  |
| Gulab Jamun | Desserts | [Bowl of Gulab Jamun.JPG](https://commons.wikimedia.org/wiki/File:Bowl_of_Gulab_Jamun.JPG) | Ali A. Fazal | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | 84 KB | 2148×1581 |  |
| Rasmalai | Desserts | [Mouthwatering rasmalai.jpg](https://commons.wikimedia.org/wiki/File:Mouthwatering_rasmalai.jpg) | Priyam1307 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 29 KB | 3787×3103 |  |
| Kesar Pista Kulfi | Desserts | [Matka kulfi.jpg](https://commons.wikimedia.org/wiki/File:Matka_kulfi.jpg) | Commoner247 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 28 KB | 960×1280 |  |
| Moong Dal Halwa | Desserts | [Moong dal halwa.JPG](https://commons.wikimedia.org/wiki/File:Moong_dal_halwa.JPG) | Prerna Jaddwani | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 110 KB | 2212×2212 |  |
| Vanilla Ice Cream | Desserts | [Vanilla Ice Cream in Suto, Dibrugarh,Assam,India.jpg](https://commons.wikimedia.org/wiki/File:Vanilla_Ice_Cream_in_Suto,_Dibrugarh,Assam,India.jpg) | Nilotpal Hazarika123 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 43 KB | 3060×4080 |  |
| Fruit Custard | Desserts | [Fruit custard.JPG](https://commons.wikimedia.org/wiki/File:Fruit_custard.JPG) | Deepesh chadha | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 30 KB | 4000×2248 |  |
| Tiramisu | Desserts | [A serving of tiramisu at Harkema in Amsterdam.jpg](https://commons.wikimedia.org/wiki/File:A_serving_of_tiramisu_at_Harkema_in_Amsterdam.jpg) | Jacob Bøtter | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0) | 95 KB | 1936×2592 |  |
| Gajar Ka Halwa | Desserts | [Delicious Gajar Ka Halwa.jpg](https://commons.wikimedia.org/wiki/File:Delicious_Gajar_Ka_Halwa.jpg) | Sharvarism | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 109 KB | 3600×2400 |  |
| Chocolate Brownie with Ice Cream | Desserts | [Brownie with ice cream.jpg](https://commons.wikimedia.org/wiki/File:Brownie_with_ice_cream.jpg) | Alexjj0110 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 52 KB | 2592×4608 |  |
| Masala Chai | Beverages | [Masala chai served in two earthen kulhad cups on tray.jpg](https://commons.wikimedia.org/wiki/File:Masala_chai_served_in_two_earthen_kulhad_cups_on_tray.jpg) | Gkm563 | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) | 75 KB | 4096×3072 |  |
| Filter Coffee | Beverages | [GKN Filter Coffee DSC 1038.JPG](https://commons.wikimedia.org/wiki/File:GKN_Filter_Coffee_DSC_1038.JPG) | Pranchiyettan | [CC BY-SA 2.5 in](https://creativecommons.org/licenses/by-sa/2.5/in/deed.en) | 54 KB | 2361×1574 |  |
| Sweet Lassi | Beverages | [Banarasi Lassi.jpg](https://commons.wikimedia.org/wiki/File:Banarasi_Lassi.jpg) | Harshmander Rastogi | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 70 KB | 2109×2610 |  |
| Mango Lassi | Beverages | [Tasty Mango lassi picture.JPG](https://commons.wikimedia.org/wiki/File:Tasty_Mango_lassi_picture.JPG) | Nithyasrm | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 33 KB | 2848×4272 |  |
| Fresh Lime Soda | Beverages | [Fresh Lime.JPG](https://commons.wikimedia.org/wiki/File:Fresh_Lime.JPG) | Siddhantsahni28 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 55 KB | 2815×2160 |  |
| Masala Chaas | Beverages | [Masala chaas.JPG](https://commons.wikimedia.org/wiki/File:Masala_chaas.JPG) | Nithyasrm | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 55 KB | 2848×4272 |  |
| Mineral Water (1 L) | Beverages | [Acqua Panna mineral water in a glass bottle - 20140408.jpg](https://commons.wikimedia.org/wiki/File:Acqua_Panna_mineral_water_in_a_glass_bottle_-_20140408.jpg) | Smuconlaw. | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 103 KB | 1518×3264 |  |
| Cold Coffee with Ice Cream | Beverages | [Cold coffee with chocolate stick.jpg](https://commons.wikimedia.org/wiki/File:Cold_coffee_with_chocolate_stick.jpg) | Shreya13jain | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | 29 KB | 2368×3200 |  |

## Homepage hero image

| Slot | Asset | Aspect / Size | Source file | Creator | Licence | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Homepage arched doorway (`site.opening`) | `hero-opening-5e28424a.webp` (`214 KB`) | `4:5` (`1080×1350`) | [Nawabi Chicken Dum Biryani.jpg](https://commons.wikimedia.org/wiki/File:Nawabi_Chicken_Dum_Biryani.jpg) | Ravichouhan208 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | Used automatically when no custom `SitePhoto` (`place="opening"`) is uploaded. Uploading a first photo under **Settings → Website** overrides it. |

## Updating or replacing a dish image

- **In the app (Manager / Owner with `manage_menu`):** Open **Menu → Edit item** (or **Menu → Many photos**) and upload a JPEG, PNG, or WebP. It is automatically cropped to 1:1 WebP (800×800), stripped of metadata, and overrides `photo_asset`.
- **Removing a dish image:** Clicking **Remove photo** clears both any uploaded override and `photo_asset`, restoring the fallback icon.
