"""Assert and record the customer and operator workflows shown in the product showcase."""
from datetime import datetime, timedelta, timezone
import base64
import importlib
import re
import secrets
import time
from pathlib import Path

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
    d.page.get_by_label("Password").fill(secrets.token_urlsafe(24))
    d.step("Create a temporary demo account", "Synthetic address · password hidden")
    d.page.get_by_role("button", name="Create account", exact=True).click()
    expect(d.button("Profile")).to_be_visible(timeout=20000)
    d.button("Profile").click()
    d.page.get_by_role("combobox",name="Diet").select_option("veg")
    d.page.get_by_role("button", name="peanut", exact=True).click()
    d.step("Save delivery and dietary preferences", "Vegetarian · peanut exclusion")
    d.button("Save preferences").click()
    d.hold()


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
    send(d, "Find a dosa")
    expect(d.page.locator(".answer .dish").first).to_be_visible()
    d.step("Natural-language discovery", "Genie searched the live catalogue")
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


def hybrid(d):
    d.tool("Find food by text, photo or menu")
    dialog=d.page.get_by_role("dialog")
    dialog.get_by_label("Describe your dish").fill("steamed rice cakes")
    dialog.get_by_role("button",name="Find dishes").click()
    expect(dialog.locator(".dish").first).to_contain_text("Idli")
    d.step("Search by a food description", "Semantic and lexical signals retrieve a named dish family")
    dialog.get_by_role("button",name="Explore Idli Sambar connections").click()
    expect(dialog.get_by_text("Food graph",exact=True)).to_be_visible()
    d.step("Inspect the food graph", "Dish family, cuisine and source-backed links")


def menu_ocr(d):
    d.tool("Find food by text, photo or menu")
    dialog=d.page.get_by_role("dialog")
    dialog.get_by_label("Search with").select_option("menu")
    dialog.locator('input[type="file"]').set_input_files(str(Path("data/discovery/sample-menu.png").resolve()))
    d.step("Upload a sample menu screenshot", "English text is read by local OCR")
    dialog.get_by_role("button",name="Find dishes").click()
    expect(dialog.locator(".dish").first).to_contain_text("Masala Dosa")
    d.step("Match recognized menu text to live dishes")
    d.hold()


def photo(d):
    d.tool("Find food by text, photo or menu")
    dialog=d.page.get_by_role("dialog")
    dialog.get_by_label("Search with").select_option("photo")
    png=d.page.evaluate("""async()=>{
      const bmp=await createImageBitmap(await (await fetch('/food1.webp')).blob());
      const canvas=document.createElement('canvas');canvas.width=210;canvas.height=210;
      const w=bmp.width/4,h=bmp.height/4;
      canvas.getContext('2d').drawImage(bmp,2*w,0,w,h,0,0,210,210);
      return canvas.toDataURL('image/png').split(',')[1];
    }""")
    dialog.locator('input[type="file"]').set_input_files({"name":"Reference dosa photo.png","mimeType":"image/png","buffer":base64.b64decode(png)})
    d.step("Upload a cropped reference food photo", "Visual similarity retrieves catalogue candidates")
    dialog.get_by_role("button",name="Find dishes").click()
    expect(dialog.locator(".dish").first).to_contain_text("Dosa",timeout=45000)
    dialog.locator(".dish .add").first.click()
    expect(d.button("Cart, 1 items")).to_be_visible()
    d.step("Open a matching listing and add it to the cart")


def memory(d):
    d.seed_order("D0001")
    d.tool("Inspect and edit preference memory")
    expect(d.page.get_by_text("Inferred from 1 order",exact=False).first).to_be_visible()
    d.step("Inspect learned preferences", "Confidence and timestamps come from the saved receipt")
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
    d.page.get_by_label("Total plan budget").fill("3500")
    d.button("Generate meal plan").click()
    expect(d.page.get_by_role("heading",name=name)).to_be_visible()


def plans(d):
    plan_ui(d)
    expect(d.button("Substitute")).to_have_count(7)
    d.step("Generate a seven-day lunch plan", "Each meal stays within the plan allocation")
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
    d.button("Save reminder preferences").click()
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
    d.step("Monthly spending and estimated pace")
    d.page.get_by_role("dialog").locator("h3").last.scroll_into_view_if_needed()


def bench(d):
    d.tool("Evaluation results")
    expect(d.page.locator(".bench h3")).to_contain_text("/40 passed")
    d.step("Inspect a versioned 40-scenario evaluation", "Measured successes, policy checks and failures")
    d.page.get_by_label("Result").select_option("0")
    row=d.page.locator(".bench details").first
    row.locator("summary").click()
    d.step("Inspect a recorded outcome and trace")
    row.get_by_role("button",name="Replay with isolated test account").click()
    expect(d.page.locator(".bench h3")).to_contain_text("/1 passed",timeout=60000)
    d.step("Replay the case into a separate evaluation run")
    with d.page.expect_download() as item:
        d.button("Export evaluation run").click()
    assert item.value.suggested_filename.endswith(".json")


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
    d.step("Listen to a synthetic microphone request", "English speech is processed locally")
    d.hold(3200)
    d.page.get_by_label("Stop recording",exact=True).click()
    expect(d.page.get_by_label("Message Genie")).to_have_value(re.compile("brown",re.I),timeout=30000)
    d.step("Review the editable transcript before sending")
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
    d.step("Listen to the spoken checkout preview", "The recorded audio is the application’s actual reply")
    d.hold(4200)
    d.page.get_by_role("button",name=re.compile("Confirm order")).last.click()
    expect(d.page.locator(".tracker").last).to_be_visible()
    d.step("Explicit confirmation commits the order")


def hinglish(d):
    d.context.grant_permissions(["microphone"],origin=d.base)
    d.button("Chat").click()
    d.page.get_by_label("Spoken input language").select_option("hi-IN")
    d.step("Switch to Hindi / Hinglish speech", "The local recognizer produces an editable Romanized draft")
    d.page.get_by_label("Voice input",exact=True).click()
    d.hold(3300)
    d.page.get_by_label("Stop recording",exact=True).click()
    expect(d.page.get_by_label("Message Genie")).to_have_value(re.compile("masala dosa",re.I),timeout=40000)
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
    d.page.locator(".dish .add").first.click()
    d.button("Cart, 1 items").click()
    expect(d.page.get_by_role("dialog")).to_be_visible()
    d.step("Open the same cart and review the total on mobile")


SECTIONS = [
    [(1,"Account and dietary profile","Temporary credentials and reusable delivery preferences",signup,{"blank":True}),
     (2,"Catalogue and menus","Filters, restaurant hours and structured dish information",catalogue,{}),
     (3,"Conversation and cart edits","Find a dish, resolve a follow-up and inspect tool activity",chat,{}),
     (4,"Checkout and live orders","Preview, approve, receive a receipt and track the order",checkout,{})],
    [(5,"Dietary and budget policy","Apply known exclusions and block an ineligible selection",policy,{}),
     (6,"High-value confirmation","Approve a total above ₹2,000, then confirm the renewed preview",high_value,{}),
     (7,"Delivery estimates","Inspect preparation, estimated travel and uncertainty",external("showcase_commerce","delivery_estimates"),{}),
     (8,"MCP interoperability","Authenticated Streamable HTTP with core and opt-in features",external("showcase_commerce","mcp_interoperability"),{})],
    [(9,"Hybrid retrieval and food graph","Semantic ranking, food relationships and provenance",hybrid,{}),
     (10,"Menu screenshot discovery","Read an uploaded menu and identify live dishes",menu_ocr,{}),
     (11,"Food photo discovery","Find visually similar catalogue listings",photo,{}),
     (12,"Context-aware recommendations","Filter relevant meals and record recommendation feedback",external("showcase_recommendations","recommendations"),{})],
    [(13,"Preference memory","Provenance, explicit corrections, retention and erasure",memory,{}),
     (14,"Meal planning","Weekly budget allocation and substitutions",plans,{}),
     (15,"Scheduled meal drafts","Recurring reminders and approval-controlled staging",reminders,{}),
     (16,"Shared group ordering","Separate participants, budgets and organizer approval",group,{})],
    [(17,"Spending insights","Weekly and monthly views from actual simulated receipts",spending,{}),
     (18,"Voice interaction","Local speech capture, editable transcript and spoken output",voice,{}),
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
]
