# Meal recommendations and food terminology

Open **Tools → Meal recommendations**. Choose a meal, occasion, cuisine, servings and spending limit. The default meal period follows the city's local time. A dish detail offers **Find similar dishes**, which ranks related live menu options. **Suggest from my previous orders** uses retained receipt history when personalization is enabled. The ordinary cart and approval flow handles any purchase.

Weather context can come from your selection or an explicit current-weather lookup. The latter sends the city centroid and forecast variables to Open-Meteo. The app shows the source of the result and still recommends meals if the lookup fails. Weather conditions are grouped for suggestions. [Open-Meteo](https://open-meteo.com/) · [Weather data licence](https://creativecommons.org/licenses/by/4.0/).

Group suggestions use the selected open cart's restaurant, participant limits, budget headroom and stock commitments. The service evaluates each active member's dietary restrictions without displaying those restrictions to the group. The two-dish comparison lists quantities, the combined current price and the shared restaurant.

Mark a suggestion **Helpful** or **Not for me** to save explicit feedback. Open **Review saved recommendation feedback** to inspect and remove it. Feedback and a saved dish-price range affect ranking while personalization is enabled. Your order budget sets the hard limit. The recommendation service stores the dish, choice and date, keeps its revision history for 90 days and clears both when preference memory is deleted.

## Retrieval and evidence

The full-text and vector ranking queries operate over request-scoped PostgreSQL listings projected from the authoritative SQLite catalogue. Price, city, diet, allergen, stock availability and preparation facets constrain both ranks. The catalogue is checked again after inference. Suggestions may still change before checkout when stock, price or policy change.

The listening server owns a versioned derived index at `<DB_PATH>.catalogue-v1-postgres`. It warms the index after seeding and reconciles every current dish family on ranked requests. A document or embedding-model manifest change re-embeds the affected rows. Renamed or removed families are pruned, and inserts, replacements and removals publish together in a single transaction. Account documents remain request-scoped. The process handles an unavailable disk projection with an in-memory index, and standard commerce search can fall back to the policy-filtered SQLite search if semantic ranking fails.

Keep one listening server per SQLite database. The catalogue projection can be rebuilt from source. To recover a persistently unavailable projection, stop the server, move only the catalogue sidecar aside, and restart with the same SQLite file and model bundle. Allow the warm-up or first ranked query to finish. The SQLite database and Bench sidecar have separate lifecycles.

The food graph records menu declarations, cuisine links, related dish families, ingredient synonyms and their published glossary-level allergen categories separately. The synthetic source does not list recipe ingredients. This is why the graph has no recipe-level `CONTAINS` claims. [FSSAI display guidance](https://fssai.gov.in/upload/uploadfiles/files/Guidance_Note_Labelling_23_02_2022.pdf#page=5) · [FSSAI labelling regulations](https://fssai.gov.in/docs/food-law/regulations/Comp_Labelling_Display_Version_IX_04_12_2026.pdf#page=19) · [FDA label guidance for whey and milk](https://www.fda.gov/consumers/consumer-updates/have-food-allergies-read-label).

The automated tests cover food and group limits, options under a budget, live availability, city-weather fallback, feedback lifecycle and privacy, previous receipts at updated prices, similar dishes and typed PostgreSQL scope. The showcase demonstrates manual weather context, feedback history and semantic alternatives with actual browser requests. Context labels are curated for supported catalogue dish families. The optional collaborative recommender requires reliable cross-account interaction data.


## Image search verification

**Tools → Find food by text, photo or menu** previews the chosen upload in the browser. Recognition runs on the Twiggy Genie server with [pinned Tesseract language packs](../../data/discovery/models.json) and does not transfer images to a model provider. Automatic menu mode combines English, Hindi, Tamil, Kannada, Telugu, Marathi and Bengali packs. It reports the scripts found in recognized text. Devanagari may represent Hindi and Marathi. It does not identify the language solely from that script. The API also accepts an explicit menu language in the `language` query parameter.

English-only and mixed Devanagari/Latin and Tamil/Latin screenshots passed the live catalogue match tests. OCR matches currently known dish names across the catalogue, including menu listings without a reference photograph. Low OCR assurance or no eligible name yields an explanation and no dish cards.

The visual tests submitted five independent food photographs. The labelled family appeared in the first three results for all five and at rank one for two. A real traffic-light photograph and an uploaded menu screenshot both yielded no food-photo results. The cosine cutoff and neighborhood width control which suggestions are shown. This small benchmark covers the stated fixtures. It does not establish general recognition accuracy or food eligibility from visual appearance. [Photo sources and licences](../../tests/fixtures/discovery/README.md).

The operator Retrieval Explorer exposes each of six logical collections with an identified dataset and ranking backend. Dish queries expose the eligible listing count, lexical and semantic candidate counts, union size, reranked count, post-inference returns and timing. Queries with unsupported allergy restrictions yield zero dish candidates. The offline text benchmark reports ranked retrieval alongside scope-specific hard policy tests. [Benchmark runner](../../scripts/discovery-benchmark.mjs).
