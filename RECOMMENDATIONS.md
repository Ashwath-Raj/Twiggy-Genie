# Meal recommendations and food terminology

Open **Tools → Meal recommendations**. Choose a meal, occasion, cuisine, servings and spending limit. The default meal period follows the city's local time. A dish detail offers **Find similar dishes**, which ranks related live menu options. **Suggest from my previous orders** uses retained receipt history when personalization is enabled. The ordinary cart and approval flow handles any purchase.

Weather context can come from your selection or an explicit current-weather lookup. The latter sends the city centroid and forecast variables to Open-Meteo. The app shows the source of the result and still recommends meals if the lookup fails. Weather conditions are grouped for suggestions. [Open-Meteo](https://open-meteo.com/) · [Weather data licence](https://creativecommons.org/licenses/by/4.0/).

Group suggestions use the selected open cart's restaurant, participant limits, budget headroom and stock commitments. The service evaluates each active member's dietary restrictions without displaying those restrictions to the group. The two-dish comparison lists quantities, the combined current price and the shared restaurant.

Mark a suggestion **Helpful** or **Not for me** to save explicit feedback. Open **Review saved recommendation feedback** to inspect and remove it. Feedback affects recommendations while personalization is enabled. The recommendation service stores the dish, choice and date, keeps its revision history for 90 days and clears both when preference memory is deleted.

## Retrieval and evidence

The full-text and vector ranking queries operate over request-scoped PostgreSQL listings projected from the authoritative SQLite catalogue. Price, city, diet, allergen, stock availability and preparation facets constrain both ranks. The catalogue is checked again after inference. Suggestions may still change before checkout when stock, price or policy change.

The food graph records menu declarations, cuisine links, related dish families, ingredient synonyms and their published glossary-level allergen categories separately. The synthetic source does not list recipe ingredients. This is why the graph has no recipe-level `CONTAINS` claims. [FSSAI display guidance](https://fssai.gov.in/upload/uploadfiles/files/Guidance_Note_Labelling_23_02_2022.pdf#page=5) · [FSSAI labelling regulations](https://fssai.gov.in/docs/food-law/regulations/Comp_Labelling_Display_Version_IX_04_12_2026.pdf#page=19) · [FDA label guidance for whey and milk](https://www.fda.gov/consumers/consumer-updates/have-food-allergies-read-label).

The automated tests cover food and group limits, options under a budget, live availability, city-weather fallback, feedback lifecycle and privacy, previous receipts at updated prices, similar dishes and typed PostgreSQL scope. The showcase demonstrates manual weather context, feedback history and semantic alternatives with actual browser requests. Context labels are curated for supported catalogue dish families. The optional collaborative recommender requires reliable cross-account interaction data.
