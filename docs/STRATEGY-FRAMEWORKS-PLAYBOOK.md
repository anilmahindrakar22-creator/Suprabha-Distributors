# Strategy frameworks playbook — Suprabha Distributors

How standard consulting frameworks apply to a diagnostics equipment and reagent distribution business, and where each one plugs into Suprabha 80 and Suprabha OS.

This is a management thinking aid, not a system requirement. Where it touches the system, the governing documents are [Suprabha 80](SUPRABHA80-PROFITABLE-WALLET-CAPTURE.md) and the [Customer Pricing Engine](CUSTOMER-PRICING-ENGINE-IMPLEMENTATION.md).

## Operating cadence

| When | Framework | Question it answers | Output |
|---|---|---|---|
| Yearly | Porter's Five Forces | Where is our margin structurally threatened, and what protects it? | Defensibility priorities |
| Yearly | BCG matrix | Which principals and test categories do we back, hold, or exit? | Portfolio decisions |
| Quarterly | Profitability framework | Which accounts actually make money after cost to serve and credit? | Net-profit account ranking |
| Weekly | Issue tree + MECE | Why is this priority wallet not ours? | One primary constraint per opportunity |
| Weekly | 3Cs & 4Ps | What exactly do we offer to win it? | Account action plan |
| When value leaks | Value chain | Where between principal and customer are we losing money? | Leak fixes |
| During rollout | McKinsey 7S | Will people actually work the new way? | Alignment checklist |

## 1. Profitability framework — the distributor's profit equation

The textbook form is Profit = Price × Volume − (Fixed + Variable). For a distributor, measure each account as:

> Account profit = Σ (price − landed cost) × volume − cost to serve − cost of credit − expiry and write-offs

- **Cost to serve:** sales visits, delivery frequency, cold chain, installation and service calls.
- **Cost of credit:** average outstanding × receivable days × cost of money. A slow payer at a high GP% can earn less than a prompt payer at a lower GP%.
- **Expiry and write-offs:** reagents are perishable, so slow movers and over-stocking destroy margin quietly.

**Use:** rank accounts by net profit, not by turnover or GP%. This supplies the arithmetic behind Suprabha 80's "Wallet Capture × Absolute GP × Cash Conversion × Capital Efficiency × Retention Value".

## 2. Issue tree and MECE — the Constraint Engine

"Why is this wallet not ours?" is the root of the issue tree. Its first level is MECE:

- **We cannot supply:** PORTFOLIO, AVAILABILITY
- **Customer cannot switch:** INSTRUMENT, CONTRACT_TENDER, CLINICAL
- **Customer will not switch:** PRICE, SERVICE, RELATIONSHIP
- **We will not sell:** CREDIT
- **Not yet diagnosed:** UNKNOWN

The full definitions and tie-break rules are in [Suprabha 80 — Engine B](SUPRABHA80-PROFITABLE-WALLET-CAPTURE.md#4-engine-b--constraint-engine-why-we-are-not-winning). The key rule: structural constraints come before price. A discount cannot beat a closed instrument, a tender award, or a stock-out.

Then test each hypothesis with data (Tally history, installed-base records, receivables) before acting.

## 3. BCG growth-share matrix — principals and test categories

For a distributor, read the axes as:

- **Share:** our share of the customer wallet for that category in our territory.
- **Growth:** how fast test volumes in that category are growing in our territory.

| | Low share | High share |
|---|---|---|
| **High growth** | **Question marks** — new test menus where we are small. Invest selectively or exit. | **Stars** — growing categories where we are strong. Protect availability and service. |
| **Low growth** | **Dogs** — weak principals or slow SKUs with expiry risk. Rationalise. | **Cash cows** — routine reagents on placed instruments. Protect margin, collect cash. |

Link to pricing roles: cash cows hold target margin; specialty and star products carry stronger margins; milk/traffic products are the deliberate low-margin exception, justified only by total-account economics.

**Use:** run quarterly from Tally sales by principal or division. A dog principal tying up working capital and expiry risk is a candidate to drop.

## 4. Porter's Five Forces — diagnostics distribution

| Force | In our market | Pressure |
|---|---|---|
| Supplier power (principals) | They set margins and territories and can appoint another distributor or sell direct. | High |
| Buyer power | Lab chains and hospital tenders consolidate purchasing; small labs and nursing homes have little power. | Mixed, rising |
| Substitutes | Manufacturer-direct sales, B2B e-commerce, closed systems that tie reagents to one brand. | Medium |
| New entrants | Easy for trading-only distributors; hard for anyone needing installation, service and cold chain. | Low–medium |
| Rivalry | Other distributors cut price on the same SKUs. | High |

**Implication:** price is a weak moat. Defensibility comes from installed instruments, service capability, cold-chain reliability and the principal relationship. This is why Suprabha 80 forbids price cuts just because share is low.

## 5. Value chain — where value is created or lost

Principal sourcing → inbound and cold storage → inventory → order capture → pick, pack and cold-chain dispatch → billing → collection → installation and service.

| Stage | Typical leak | Measure |
|---|---|---|
| Sourcing | Missed principal schemes, unclear landed cost | Landed cost vs. invoice cost |
| Inventory | Expiry, stock-outs that send customers to competitors | Expiry write-off value, fill rate |
| Order to billing | Discount leakage, wrong price | Billed vs. governed price exceptions |
| Dispatch | Cold-chain breaks, late delivery | On-time in-full, temperature excursions |
| Collection | Overdue receivables | Receivable days, overdue ageing |
| Service | Slow repairs that lose the whole reagent stream | Instrument downtime, response time |

StockFlow and the pricing engine cover the middle of the chain. The usual weak links are expiry and service turnaround, so measure them first.

## 6. 3Cs and 4Ps — a specific growth move

Use for one decision at a time: a new district, a new principal, or attacking one large account.

- **Customer:** test volumes, decision-maker, current supplier, pain points.
- **Company:** can we supply and service it; what credit and capital does it take?
- **Competitor:** who holds the instrument, the contract and the relationship?
- **Product:** reagent rental, placement or bundle.
- **Price:** a governed price within the pricing engine's levels; never below the absolute floor.
- **Place:** delivery frequency, stock commitment, cold chain.
- **Promotion:** demo, CME, scientific support, management visit.

## 7. McKinsey 7S — making Suprabha OS stick

| S | What must align |
|---|---|
| Strategy | Profitable wallet share, not turnover. |
| Structure | Every priority account has a named owner. |
| Systems | Suprabha OS and Tally as the single source of truth. |
| Shared values | No silent discounts; every exception has a reason and an approver. |
| Skills | Salespeople diagnose the real constraint instead of quoting a price. |
| Style | Management reviews the short ranked action list weekly. |
| Staff | Incentives reward GP and collections, not volume alone. |

The most common failure is changing systems while incentives still pay on turnover.
