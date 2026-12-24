"""Assert and record the customer and operator workflows shown in the product showcase."""
from datetime import datetime, timedelta, timezone
import importlib
import re
import secrets
import time

from playwright.sync_api import expect

expect.set_options(timeout=25000)


def external(module, name):
    return lambda d: getattr(importlib.import_module(module), name)(d)


def signup(d):
    d.button("Sign in").click()
    d.page.get_by_role("button", name="Create an account").click()
    email = "demo-diner-" + secrets.token_hex(3) + "@example.invalid"
    d.page.get_by_label("Name",exact=True).fill("Demo diner")
    d.page.get_by_label("Email").fill(email)
    password = secrets.token_urlsafe(24)
    d.page.get_by_label("Password").fill(password)
    d.step("Create a temporary demo account", "Synthetic address · password hidden")
    d.page.get_by_role("button", name="Create account", exact=True).click()
    expect(d.button("Profile")).to_be_visible(timeout=20000)
    d.button("Profile").click()
    d.page.get_by_role("combobox",name="Diet").select_option("veg")
    d.page.get_by_role("button", name="peanut", exact=True).click()
    d.step("Save delivery and dietary preferences", "Vegetarian · peanut exclusion")
    d.button("Save preferences").click()
    d.button("Profile").click()
    d.page.get_by_text("Account recovery", exact=True).click()
    d.page.add_style_tag(content="dialog input[readonly]{-webkit-text-security:disc}")
    d.page.get_by_label("Current password",exact=True).fill(password)
    d.button("Generate recovery code").click()
    code = d.page.get_by_label("Your recovery code").input_value()
    assert len(code)==43
    d.step("Create a single-use offline recovery code", "The disposable code is masked in this recording.")
    d.button("Hide recovery code").click()
    d.button("Sign out").click()
    d.button("Sign in").click()
    d.button("Recover with a saved code").click()
    d.page.add_style_tag(content='dialog input[name="code"]{-webkit-text-security:disc}')
    d.page.get_by_label("Email").fill(email)
    d.page.get_by_label("Recovery code").fill(code)
    d.page.get_by_label("New password").fill(secrets.token_urlsafe(24))
    d.button("Reset password").click()
    expect(d.page.get_by_role("status").filter(has_text="Password reset")).to_be_visible()
    d.step("Reset the password and revoke previous sessions")


def catalogue(d):
    d.button("Veg only").click()
    expect(d.page.get_by_role("heading", name="Matching dishes")).to_be_visible()
    d.step("Find vegetarian listings across restaurants")
    d.page.locator(".dish .photoBtn").first.click()
    expect(d.page.get_by_role("dialog")).to_contain_text("Listed allergens")
    d.step("Inspect structured dish metadata", "Only catalogue-listed information is shown")
    d.page.get_by_role("button", name=re.compile("View menu")).click()
    expect(d.page.get_by_role("dialog").locator(".dish").first).to_be_visible()
    d.step("Browse the restaurant menu", "Opening status, business hours and rating")


def send(d, text):
    d.page.get_by_label("Message Genie").fill(text)
    d.button("Send to Genie").click()


def chat(d):
    d.button("Chat").click()
    send(d, "How much did I spend this week; find a dosa")
    expect(d.page.locator(".answer .dish").first).to_be_visible()
    expect(d.button("Open Spending")).to_be_visible()
    d.step("Spending and discovery in one request", "One reply combines live catalogue results and personal receipt history.")
    send(d, "Add the first one")
    expect(d.page.get_by_role("button", name=re.compile("Confirm order"))).to_be_visible()
    send(d, "Make it two")
    expect(d.page.get_by_role("button",name="Cart, 2 items",exact=True)).to_be_visible()
    d.step("Follow-up reference resolves the selected dish", "The quantity changes on the same cart")
    d.page.locator(".answer details").last.locator("summary").click()
    d.step("Inspect the tool call", "Name, result and response time")


def review(d, *, group=False):
    d.page.get_by_role("button", name=re.compile("Review order")).last.click()
    expect(d.page.get_by_role("button", name=re.compile("Confirm order"))).to_be_visible()
    if not group:
        d.step("Review the exact items and total", "Approval is still pending")
    d.page.get_by_role("button", name=re.compile("Confirm order")).last.click()
    expect(d.page.locator(".tracker").last).to_be_visible()


def checkout(d):
    d.page.locator(".dish .add").first.click()
    d.button("Cart, 1 items").click()
    review(d)
    d.step("Place the simulated order", "A receipt appears after backend confirmation")
    d.button("Orders").click()
    expect(d.page.get_by_role("dialog").locator(".tracker").first).to_be_visible()
    d.step("Track the same order in persistent history")
    cancel_order=d.page.get_by_role("dialog",name="Your orders").get_by_role("button",name="Cancel order",exact=True)
    if cancel_order.count():
        cancel_order.click()
        cancel=d.button("Confirm cancellation")
        if cancel.is_visible():
            cancel.click()
            expect(d.page.locator(".tracker").last).to_contain_text("cancelled")


def policy(d):
    d.button("Chat").click()
    send(d, "Strictly vegetarian. No peanuts or tree nuts. My budget is ₹450.")
    expect(d.page.locator(".answer").last).to_be_visible()
    d.step("Persist compound dietary, allergen and budget restrictions")
    send(d, "Add butter chicken")
    expect(d.page.locator(".answer").last).to_contain_text(re.compile("preference|diet|vegetarian|couldn|fit|match", re.I))
    d.step("Reject a conflicting selection", "No prohibited item reaches checkout")
    d.button("Profile").click()
    d.step("View the saved profile separately from current order limits")
    d.button("Close").click()
    expect(d.page.get_by_label("Message Genie")).to_be_visible()


def high_value(d):
    dish=d.api("restaurants/search", {"min_price": 180, "limit": 1})["dishes"][0]
    qty=2000//dish["price"]+1
    d.api("cart/items", {"dish_id":dish["id"],"quantity":qty})
    d.page.reload(wait_until="domcontentloaded")
    d.button("Cart, "+str(qty)+" items").click()
    d.page.get_by_role("dialog").get_by_role("button",name=re.compile("Review order")).click()
    approve=d.page.get_by_role("button",name=re.compile("Approve high total"))
    expect(approve).to_be_visible()
    d.step("High-value checkout requires a second approval", "Total exceeds ₹2,000")
    approve.click()
    confirm=d.page.get_by_role("button",name=re.compile("Confirm order"))
    expect(confirm).to_be_visible()
    d.step("A newly issued preview awaits final confirmation")
    confirm.click()
    expect(d.page.locator(".tracker").last).to_be_visible()
    d.step("The backend creates one order after both approvals")


def memory(d):
    d.seed_order("D0001")
    d.button("Chat").click()
    send(d,"Remember my preferred price range is ₹200 to ₹350")
    expect(d.page.locator(".answer").last).to_contain_text("preferred range")
    d.step("Save a price range directly from chat", "This preference does not change the checkout ceiling.")
    d.tool("Inspect and edit preference memory")
    expect(d.page.get_by_text("Inferred from 1 order",exact=False).first).to_be_visible()
    expect(d.page.get_by_text("Preferred price range · ₹200–350",exact=True)).to_be_visible()
    d.step("Inspect learned and explicitly saved preferences", "Receipt provenance and the chat source are shown.")
    d.page.get_by_text("Source receipts",exact=True).first.click()
    d.hold()
    d.page.get_by_text("Save a preference",exact=True).click()
    d.page.get_by_label("Preference type").select_option("spice")
    d.page.get_by_label("Preferred value").fill("2")
    d.button("Save preference").click()
    expect(d.page.get_by_text("Explicit preference",exact=False).first).to_be_visible()
    d.step("Save an explicit preference", "User preferences take priority")
    d.button("Delete preference memory").click()
    d.button("Confirm deletion").click()
    expect(d.page.get_by_text("No stored preferences.")).to_be_visible()
    d.step("Erase stored preference memory", "The original financial receipt stays in Orders")


def plans_tool(d, tab):
    d.tool("Meal plans, schedules, shared carts and spending")
    d.button(tab).click()


def future():
    return datetime.now(timezone(timedelta(hours=5,minutes=30)))+timedelta(days=2)


def plan_ui(d, name="Office lunches"):
    plans_tool(d,"Meal plans")
    d.page.get_by_label("Plan name").fill(name)
    d.page.get_by_label("Start date").fill(future().date().isoformat())
    d.page.get_by_label("Duration").select_option("7")
    d.page.get_by_label("Total plan budget").fill("5000")
    d.page.get_by_label("Portions per meal").fill("2")
    d.page.get_by_label("Max preparation").fill("40")
    d.page.get_by_label("Max repeats per dish family").fill("2")
    d.button("Generate meal plan").click()
    expect(d.page.get_by_role("heading",name=name)).to_be_visible()


def plans(d):
    plan_ui(d)
    expect(d.button("Substitute")).to_have_count(7)
    d.step("Optimize a seven-day plan for two people", "Household portions, preparation time and dish repeats are included.")
    d.button("Substitute").first.click()
    expect(d.page.get_by_label("Alternative dish")).to_be_visible()
    d.step("Choose a currently eligible substitution")
    d.button("Replace meal").click()
    expect(d.page.get_by_label("Alternative dish")).to_have_count(0)
    d.step("The saved plan reflects the change")


def reminders(d):
    plan_ui(d,"Weekly draft example")
    d.button("Schedule draft").first.click()
    d.page.get_by_label("Draft name").fill("Lunch reminder")
    d.page.get_by_label("Review time").fill(future().strftime("%Y-%m-%dT12:00"))
    d.page.get_by_label("Recurrence").select_option("weekly")
    d.step("Set up a recurring meal draft", "Weekly · user approval required")
    d.button("Save scheduled draft").click()
    d.button("Scheduled drafts").click()
    d.page.get_by_label("Show due reminders").check()
    d.context.grant_permissions(["notifications"],origin=d.base)
    d.page.get_by_label("Browser alerts while Twiggy Genie is open").check()
    d.button("Save reminder preferences").click()
    if d.page.evaluate("Notification.permission") == "granted":
        expect(d.page.get_by_text("Browser alerts are enabled for this account.")).to_be_visible()
        d.step("Enable browser alerts while the app is open", "Due alerts respect quiet hours and browser permission.")
    else:
        expect(d.page.get_by_role("alert")).to_contain_text("Browser permission is off")
        d.step("Use in-app reminders when browser alerts are blocked", "The draft remains available for review.")
    expect(d.page.get_by_text("Lunch reminder",exact=True)).to_be_visible()
    d.step("Saved draft with notification preferences")
    d.button("Review in cart").click()
    expect(d.page.get_by_role("dialog").get_by_role("button",name=re.compile("Review order"))).to_be_visible()
    d.step("The reminder stages a cart for review")


def group(d):
    plans_tool(d,"Shared groups")
    d.page.get_by_label("Restaurant",exact=True).select_option("R001")
    d.page.add_style_tag(content="input[readonly] {-webkit-text-security:disc}")
    d.button("Create group").click()
    code=d.page.get_by_label("Share this code").input_value()
    guest=d.account(name="Guest diner")
    d.page.get_by_label("Share this code").evaluate("(e)=>e.style.webkitTextSecurity='disc'")
    __import__("showcase").request(d.base, "shared-groups/join", guest, {"key":code,"budget":800})
    with d.browser.new_context(viewport={"width":1280,"height":832}) as context:
        context.add_init_script("sessionStorage.setItem('twiggy',"+__import__("json").dumps(guest)+");sessionStorage.setItem('member','yes')")
        p=context.new_page()
        p.goto(d.base)
        expect(p.locator(".dish").first).to_be_visible()
        p.get_by_role("button",name="Workspace tools",exact=True).click()
        p.get_by_role("button",name="Meal plans, schedules, shared carts and spending",exact=True).click()
        p.get_by_role("button",name="Shared groups",exact=True).click()
        p.get_by_label("Your dish",exact=True).select_option("D0001")
        p.get_by_role("button",name="Save contribution",exact=True).click()
        expect(d.page.get_by_text("1 × Mysore Masala Dosa",exact=False).first).to_be_visible()
        d.step("Two authenticated diners contribute to a shared basket", "Participant amounts and caps are shown")
        d.button("Lock shared cart").click()
        expect(p.get_by_text("Shared cart · locked")).to_be_visible()
        d.step("Only the organizer locks and stages the shared cart")
        d.button("Review group in cart").click()
        review(d,group=True)
        expect(p.get_by_text("Shared cart · ordered")).to_be_visible()
        d.step("One confirmed order with participant allocations")


def spending(d):
    d.seed_order("D0001")
    d.seed_order("D0003")
    plans_tool(d,"Spending")
    expect(d.page.get_by_role("dialog")).to_contain_text("2 orders")
    d.step("Weekly summary from confirmed receipts", "See restaurant, cuisine and per-meal cost")
    d.page.get_by_label("Period",exact=True).select_option("month")
    expect(d.page.get_by_role("dialog")).to_contain_text("2 orders")
    d.page.get_by_label("Monthly target (₹)").fill("1000")
    d.button("Save spending target").click()
    expect(d.page.get_by_text(re.compile("left in target|over target")).first).to_be_visible()
    d.step("Compare personal spending with a monthly target", "The forecast abstains when receipt history is too sparse.")
    d.page.get_by_label("Additional spending scenario").fill("200")
    d.button("Compare scenario").click()
    expect(d.page.get_by_role("status").filter(has_text="With ₹200 added")).to_be_visible()
    d.step("Compare a hypothetical purchase", "A spending scenario leaves orders and saved plans untouched.")
    d.page.get_by_role("dialog").locator("h3").last.scroll_into_view_if_needed()


def bench(d):
    from showcase_bench import bench as record_bench
    record_bench(d)


def control(d):
    d.button("Chat").click()
    send(d,"Find dosa under ₹300")
    expect(d.page.locator(".answer .dish").first).to_be_visible()
    d.tool("Agent monitor and experiments")
    d.step("Inspect the supervised agent workflow")
    d.page.get_by_label("Inspect workflow").select_option(index=1)
    d.step("Open the individual tool and policy spans")
    d.button("Policy decisions").click()
    d.step("Read allowed operations and confirmation stages")
    d.button("Retrieval explorer").click()
    d.page.get_by_label("Query",exact=False).fill("rice crepe")
    d.button("Inspect candidates").click()
    expect(d.page.get_by_text("Dataset ",exact=False).first).to_be_visible()
    d.step("Inspect retrieval evidence by logical collection")
    d.button("Storage and recovery").click()
    expect(d.button("Rebuild catalogue index")).to_be_visible()
    d.step("Inspect catalogue projection health and recovery controls")


def ops(d):
    d.tool("Manage restaurant operations")
    expect(d.page.get_by_text("Menu & inventory",exact=True)).to_be_visible()
    d.page.get_by_label("Menu item").select_option("D0001")
    d.page.get_by_label("Units available",exact=False).fill("12")
    d.button("Update stock").click()
    d.step("Change inventory from the restaurant console", "Stock is checked again during checkout")
    d.page.get_by_text("Operator activity",exact=True).click()
    expect(d.page.get_by_text("inventory set",exact=False).first).to_be_visible()
    d.step("Inspect the restaurant audit trail and demand summary")


def experiments(d):
    d.tool("Agent monitor and experiments")
    d.button("Model registry").click()
    d.step("Inspect model and prompt versions", "Availability and promotion history")
    d.button("Experiments").click()
    d.page.get_by_role("button",name=re.compile("Run comparison")).click()
    expect(d.page.get_by_text("Policy",exact=False).first).to_be_visible()
    result=d.page.locator("details").filter(has_text="baseline").last
    expect(result.locator("summary")).to_be_visible(timeout=65000)
    result.locator("summary").click()
    expect(d.page.get_by_role("button",name=re.compile("Export|Download")).first).to_be_visible(timeout=65000)
    d.step("Compare configurations on the same fixtures", "Outcome, latency, tool count and cost")
    with d.page.expect_download():
        d.page.get_by_role("button",name=re.compile("Export|Download")).first.click()


def voice(d):
    d.api("profile",{**d.api("profile"),"diet":"nonveg"},"PUT")
    d.page.reload(wait_until="domcontentloaded")
    expect(d.page.locator(".dish").first).to_be_visible()
    d.context.grant_permissions(["microphone"],origin=d.base)
    d.button("Chat").click()
    d.page.get_by_label("Spoken replies").click()
    d.page.get_by_label("Voice input",exact=True).click()
    d.step("Stream microphone chunks to local recognition", "The capture sends ordered PCM chunks from Chromium.")
    d.hold(3200)
    d.page.get_by_label("Stop recording",exact=True).click()
    expect(d.page.get_by_label("Message Genie")).to_have_value(re.compile("brown",re.I),timeout=30000)
    d.step("Review the editable microphone transcript")
    with d.page.expect_file_chooser() as audio:
        d.button("Upload audio clip").click()
    audio.value.set_files(str(d.destination / "english.wav"))
    expect(d.page.get_by_label("Message Genie")).to_have_value(re.compile("brown",re.I),timeout=45000)
    d.step("Upload a recording instead of opening the microphone", "The new transcript remains an editable draft.")
    with d.page.expect_response(lambda r:"/api/voice/speak" in r.url and r.ok) as reply:
        d.button("Send to Genie").click()
    d.audio=reply.value.body()
    d.audio_at=time.monotonic()-d.started
    d.step("The reply is synthesized locally", "Spoken output can be interrupted")
    expect(d.page.locator(".answer .dish").first).to_be_visible()
    d.page.locator(".answer .dish .add").first.click()
    d.button("Cart, 1 items").click()
    with d.page.expect_response(lambda r:"/api/voice/speak" in r.url and "Review your cart." in (r.request.post_data or "") and r.ok,timeout=45000) as spoken:
        d.page.get_by_role("dialog",name="Your cart").get_by_role("button",name=re.compile("Review order")).click()
    d.audio=spoken.value.body()
    d.audio_at=time.monotonic()-d.started
    d.step("Generate a spoken checkout preview", "The app reads the amount and waits for explicit confirmation.")
    d.hold(4200)
    d.page.get_by_role("button",name=re.compile("Confirm order")).last.click()
    expect(d.page.locator(".tracker").last).to_be_visible()
    d.step("Explicit confirmation commits the order")


def hinglish(d):
    d.button("Chat").click()
    d.page.get_by_label("Spoken input language").select_option("hi-IN")
    d.step("Switch to Hindi / Hinglish speech", "The local recognizer produces an editable Romanized draft")
    with d.page.expect_file_chooser() as audio:
        d.button("Upload audio clip").click()
    audio.value.set_files(str(d.destination / "hindi.wav"))
    expect(d.page.get_by_label("Message Genie")).to_have_value(re.compile("masala dosa",re.I),timeout=45000)
    d.step("Recognize the dish in the spoken request")
    d.button("Send to Genie").click()
    expect(d.page.locator(".answer .dish").first).to_contain_text("Masala Dosa",timeout=30000)
    d.step("Browse the matching dish after reviewing the transcript")


def episode_history(d):
    name="Example lunch plan"
    d.api("plans",{"name":name,"start":future().date().isoformat(),"days":1,"meals":["Lunch"],"budget":450})
    d.tool("Inspect and edit preference memory")
    d.page.locator("summary").filter(has_text="Meal activity").click()
    expect(d.page.get_by_text("plan created",exact=False)).to_be_visible()
    d.step("Inspect the stored meal activity", "Account-owned provenance and retention")
    d.button("Forget activity").click()
    expect(d.page.get_by_text("No saved meal activity.")).to_be_visible()
    d.step("Forget the activity record")
    d.button("Close").click()
    plans_tool(d,"Meal plans")
    expect(d.page.get_by_role("heading",name=name)).to_be_visible()
    d.step("The saved meal plan remains available")


def mobile(d):
    expect(d.page.locator(".dish").first).to_be_visible()
    d.page.set_viewport_size({"width":390,"height":790})
    expect(d.page.locator(".dish").first).to_be_visible()
    assert d.page.evaluate("document.body.scrollWidth <= innerWidth")
    d.step("Responsive storefront on a 390 px viewport")
    tools=d.button("Workspace tools")
    tools.focus()
    d.page.keyboard.press("Enter")
    expect(d.page.get_by_role("dialog",name="Workspace tools")).to_be_visible()
    d.page.keyboard.press("Escape")
    expect(tools).to_be_focused()
    d.step("Close the dialog with Escape and restore keyboard focus")
    d.page.locator(".dish .add").first.click()
    d.button("Cart, 1 items").click()
    expect(d.page.get_by_role("dialog")).to_be_visible()
    d.step("Open the same cart and review the total on mobile")


SECTIONS = [
    [(1,"Account and dietary profile","Temporary account, profile and single-use recovery code",signup,{"blank":True}),
     (2,"Catalogue and menus","Filters, restaurant hours and structured dish information",catalogue,{}),
     (3,"Conversation and cart edits","Combine spending and search, then edit the cart in chat",chat,{}),
     (4,"Checkout and live orders","Preview, approve, receive a receipt and track the order",checkout,{})],
    [(5,"Dietary and budget policy","Apply known exclusions and block an ineligible selection",policy,{}),
     (6,"High-value confirmation","Approve a total above ₹2,000, then confirm the renewed preview",high_value,{}),
     (7,"Delivery estimates","Inspect preparation, estimated travel and uncertainty",external("showcase_commerce","delivery_estimates"),{}),
     (8,"MCP interoperability","Authenticated Streamable HTTP with core and opt-in features",external("showcase_commerce","mcp_interoperability"),{})],
    [(9,"Hybrid retrieval and food graph","Semantic ranking, food relationships and provenance",external("showcase_discovery","hybrid"),{}),
     (10,"Multilingual menu screenshots","Read supported Indic and Latin scripts in a menu",external("showcase_discovery","multilingual_menu"),{}),
     (11,"Food photo discovery","Match an independent photo to catalogue candidates",external("showcase_discovery","independent_photo"),{}),
     (12,"Context-aware recommendations","Filter relevant meals and record recommendation feedback",external("showcase_recommendations","recommendations"),{})],
    [(13,"Preference memory","Provenance, explicit corrections, retention and erasure",memory,{}),
     (14,"Meal planning","Household portions, costs, variety and substitutions",plans,{}),
     (15,"Scheduled meal drafts","Recurring reminders and approval-controlled staging",reminders,{}),
     (16,"Shared group ordering","Separate participants, budgets and organizer approval",group,{})],
    [(17,"Spending insights","Saved receipts, history-based forecasts and spending scenarios",spending,{}),
     (18,"Voice interaction","Chunked microphone capture, editable transcript and speech preview",voice,{}),
     (19,"Genie Bench","Trace inspection, isolated replay and evaluation export",bench,{"operator":True}),
     (20,"Control Room","Agent budgets, policy decisions and retrieval evidence",control,{"operator":True})],
    [(21,"Restaurant operations","Inventory controls and an auditable kitchen console",ops,{"operator":True}),
     (22,"Commerce simulator","Apply controlled kitchen and delivery changes",external("showcase_sim","simulate_delivery"),{"operator":True}),
     (23,"Digital twin","Replay isolated scenarios with deterministic inputs",external("showcase_sim","compare_scenarios"),{"operator":True}),
     (24,"Model and prompt experiments","Compare versioned strategies using measured outcomes",experiments,{"operator":True})],
    [(25,"Order events and reordering","Inspect the lifecycle audit and stage a new validated cart",external("showcase_commerce","receipt_and_reorder"),{}),
     (26,"Hindi and Hinglish speech","Switch languages and review a Romanized transcript",hinglish,{}),
     (27,"Meal activity history","Inspect and erase activity without deleting the meal plan",episode_history,{}),
     (28,"Mobile ordering","Responsive discovery and cart review on a narrow viewport",mobile,{})],
    [(29,"Restaurant operating hours","Inspect the local clock, schedule and operator pause",external("showcase_commerce","restaurant_hours"),{"operator":True}),
     (30,"Retry-safe cart update","Replay one authenticated request without adding a second item",external("showcase_commerce","retry_safe_cart"),{})],
    [(31,"Encrypted backup and restore","Restore a local account and a confirmed receipt",
      external("showcase_backup","encrypted_restore"),{"blank":True})],
]
