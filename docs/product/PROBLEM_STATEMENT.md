# Twiggy Genie — Problem Statement

## What is the problem?

Twiggy is a food-delivery platform operating across six Indian cities. It wants customers to order food through AI assistants such as ChatGPT, Claude, and Gemini—not only through its own app.

Today, an AI assistant needs a reliable way to discover restaurants, inspect menus, manage a cart, place an order, and track delivery. These actions must work consistently and must respect each user's dietary preferences, allergies, budget, and confirmation.

## What are we building?

Twiggy Genie has three connected parts:

1. **Twiggy Commerce API** — manages restaurants, menus, users, carts, orders, and simulated delivery updates using the supplied dataset.
2. **Twiggy MCP Server** — exposes the commerce actions as authenticated MCP tools at `/mcp`, so external AI assistants can use Twiggy.
3. **Genie Web Agent** — Twiggy's own chat interface, using the same MCP tools to help users find food and complete orders.

## How should it work?

A user might say:

> “Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, and I'm vegetarian.”

The system should find suitable restaurants and dishes, check the user's constraints, build a cart, show an order preview, and wait for explicit confirmation before placing the order. It should also support follow-up changes such as changing quantity or swapping a dish.

## What must be demonstrated?

- User authentication and profile-based preferences.
- Restaurant and menu search with useful filters and delivery estimates.
- Cart and order management through the required MCP tools.
- A working MCP connection from an external client.
- A conversational Genie agent with multi-turn ordering.
- Enforced dietary, allergen, budget, and confirmation safeguards.
- Automated end-to-end evaluations with measurable results.

## What does success mean?

A user can place and track a food order through either Twiggy's own Genie interface or an external MCP-capable AI assistant. The same commerce backend and safety rules apply in both cases.

**In short:** Build a food-ordering backend that AI assistants can operate safely through MCP, plus a first-party AI agent that uses that exact same interface.
