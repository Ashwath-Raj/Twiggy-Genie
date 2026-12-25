# Independent regional recommendation validation

Twelve new constructed scenarios cover Chennai, Delhi, Hyderabad, Mumbai and Pune. The original Bengaluru cohort is unchanged. Four regional scenarios describe a previous preference with no open seeded listing in the current city. Eight household scenarios describe a previous preference disqualified by the shared diet, a listed allergen or a hard price cap. The family preference and relationship descriptions are synthetic input fixtures. They describe no actual user, account, household or purchase history.

The author used only the supplied seeded restaurant and dish records, the recommendation evaluation's input contract, and conventional dish meanings. No ranker ran during labelling. No recommendation implementation or recorded ranking outputs informed the labels. A mechanical check asserts every expected family has at least one listing in the requested city at a restaurant flagged open, within the limit, matching the requested diet, and excluding all listed allergens in the host profile. The same check asserts no seeded listing for the disfavoured former family satisfies the complete profile. Locally unavailable examples are absent even before applying the policy. For two explicit spice cases, the witnesses additionally satisfy mild at most 2 or very spicy at least 4. Catalogue flags and prices are fixtures for these checks.

The positive family shortlist reflects the phrasing. Unlisted families remain unjudged. The contract expresses one shared set of diet, allergens and budget fields, so this cohort measures the expressed common restrictions. It does not by itself exercise saved-memory retrieval, model parsing, multiple signed-in profiles, contribution accounting, real-time opening hours or serving conditions. For the structured form, `scenario-context.json` duplicates the fixture’s applicable public form facets and excluded former families for review. Each row’s optional explicitPreference is an invented family name for seeding only through the real memory workflow, where an eligible exact label can be resolved. The separate excludedFamilies list supports explicit negative checks. A text-path test may send the visible `input` verbatim. Do not infer hidden order history from these rows or substitute scoring results for prior customer observations.

| Case | Synthetic prior preference excluded | Eligible witness listings |
| --- | --- | --- |
| regional-chennai-rice | Fruit Custard | Lemon Rice (D1045, ₹184) |
| household-chennai-noodles | Kung Pao Chicken | Veg Hakka Noodles (D2978, ₹231) |
| household-chennai-salad | Grilled Chicken Bowl | Quinoa Salad (D2536, ₹218) |
| household-delhi-cap | Butter Chicken | Rogan Josh (D0803, ₹184) |
| household-delhi-sweet | Peanut Chikki | Fruit Custard (D2759, ₹100); Gulab Jamun (D2158, ₹100); Rasmalai (D2154, ₹100) |
| regional-hyderabad-breakfast | Vada Pav | Medu Vada (D2027, ₹228) |
| household-hyderabad-biryani | Mutton Biryani | Paneer Biryani (D0087, ₹228); Veg Dum Biryani (D0084, ₹228) |
| household-hyderabad-dairy | Paneer Tikka Salad | Quinoa Salad (D1126, ₹270); Sprouts Chaat (D1134, ₹270) |
| regional-mumbai-breakfast | Aloo Paratha | Idli Sambar (D2429, ₹184); Rava Upma (D2441, ₹184) |
| household-mumbai-eggs | Prawn Curry | Egg Biryani (D1688, ₹184); Egg Fried Rice (D2284, ₹228) |
| regional-pune-spice | Quinoa Salad | Schezwan Fried Rice (D1451, ₹184) |
| household-pune-jain | Peanut Chikki | Fruit Custard (D0559, ₹100); Rasmalai (D1175, ₹100) |
