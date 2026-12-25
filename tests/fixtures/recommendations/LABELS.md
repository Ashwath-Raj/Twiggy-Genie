# Independent recommendation cohort

This cohort contains 24 Bengaluru requests. The five groups cover cold start (5), dietary constraints (5), budget constraints (4), cuisine (5), and context (5). Each request is a separate scenario. Use a fresh account to preserve the cold-start scope and avoid history affecting results.

The author worked from the bundled public `restaurants.json` and `dishes.json`, plus conventional dish descriptions. The recommendation implementation, prior recommendation labels, and ranking outputs were excluded from fixture construction. The author finalized these labels before the ranker was executed. Manual positive labels represent plausible matches for the phrasing. They are a relevance shortlist. Unlisted families have no independent judgment. The labels are grouped by family and do not prescribe ranking among valid matches.

Every family has a seeded Bengaluru listing at a restaurant flagged open, compatible with the requested diet, documented allergen exclusions, and price cap. Labels strip a final portion or listing variant in parentheses. For explicitly described spice levels, the validation interprets mild as 0–2 and very spicy as 4–5. Jain and allergen assertions use catalogue metadata only. Conventional descriptions such as chilled, festive, creamy, or suitable for tea are human judgments, since the catalogue does not independently measure serving temperature, ingredients, or occasion fit. The fixture evaluates a single menu listing and price, and imposes no basket, delivery-time or clock-time assumptions.

Use each case's request and matching structured filters when the evaluation path supports them. A family match and the returned listing's policy eligibility should be measured independently. The witness table records one matching seeded listing per label for reproducibility.

| Case | Seeded witnesses |
| --- | --- |
| cold-01 | Idli Sambar (D2125, ₹272) |
| cold-02 | Chicken Kathi Roll (D2709, ₹92) |
| cold-03 | Dal Makhani (D1213, ₹184) |
| cold-04 | Masala Dosa (D2101, ₹272); Mysore Masala Dosa (D2114, ₹272) |
| cold-05 | Chocolate Brownie (D1357, ₹100) |
| diet-01 | Idli Sambar (D2125, ₹272); Medu Vada (D2109, ₹272) |
| diet-02 | Egg Fried Rice (D0469, ₹228) |
| diet-03 | Idli Sambar (D2125, ₹272); Lemon Rice (D0010, ₹228) |
| diet-04 | Chicken Kathi Roll (D2709, ₹92) |
| diet-05 | Jeera Rice (D1201, ₹184); Lemon Rice (D0010, ₹228) |
| budget-01 | Bhel Puri (D2701, ₹92); Pani Puri (D2707, ₹92) |
| budget-02 | Butter Chicken (D1202, ₹184); Rogan Josh (D1208, ₹184) |
| budget-03 | Kadai Paneer (D1205, ₹184); Paneer Butter Masala (D1214, ₹184) |
| budget-04 | Fruit Custard (D1354, ₹100); Gulab Jamun (D1375, ₹100) |
| cuisine-01 | Aloo Paratha (D2410, ₹228) |
| cuisine-02 | Veg Hakka Noodles (D0465, ₹228) |
| cuisine-03 | Chettinad Chicken (D0002, ₹286) |
| cuisine-04 | Chilli Paneer (D1651, ₹272); Veg Manchurian (D0460, ₹228) |
| cuisine-05 | Dabeli (D2711, ₹92); Pav Bhaji (D2714, ₹92); Vada Pav (D2712, ₹92) |
| context-01 | Dal Makhani (D1213, ₹184); Paneer Butter Masala (D1214, ₹184) |
| context-02 | Fruit Custard (D1354, ₹100); Rasmalai (D0761, ₹124) |
| context-03 | Bhel Puri (D2701, ₹92); Medu Vada (D2109, ₹272); Pani Puri (D2707, ₹92) |
| context-04 | Idli Sambar (D2125, ₹272); Rava Upma (D0009, ₹228) |
| context-05 | Butter Chicken (D1202, ₹184); Rogan Josh (D1208, ₹184) |
