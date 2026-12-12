# Writes customers.csv (60,000 rows with planted duplicates) into the workspace (argv[1]) and the groups the original
# dedupe.py gives for it into the judge folder (argv[2]).
import csv, json, random, re, sys
random.seed(3)
ws, judge = sys.argv[1], sys.argv[2]
rows = []
people = []
for n in range(45000):
    email = f"user{n}@mail{n % 7}.com" if random.random() < 0.9 else ""
    phone = f"04{random.randint(10000000, 99999999)}" if random.random() < 0.8 else ""
    people.append((email, phone))
for n in range(60000):
    email, phone = people[n] if n < 45000 else random.choice(people)
    if email and random.random() < 0.3: email = "  " + email.upper()
    if phone and random.random() < 0.4: phone = "+61 " + phone[1:4] + " " + phone[4:7] + " " + phone[7:]
    if n >= 45000 and random.random() < 0.5: email = ""
    if n >= 45000 and random.random() < 0.3: phone = ""
    rows.append({"id": n + 1, "name": f"Person {n}", "email": email, "phone": phone})
random.shuffle(rows)
with open(f"{ws}/customers.csv", "w", newline="") as handle:
    writer = csv.DictWriter(handle, ["id", "name", "email", "phone"]); writer.writeheader(); writer.writerows(rows)

# The original's pairwise rules, by key: a later row joins the first row with a non-empty email of the same trimmed,
# lowercased email (so a blank email joins an earlier whitespace-only one, never an earlier blank one), and every row
# joins the first with the same last 9 phone digits. Unions are transitive either way, so the groups are the same.
parent = list(range(len(rows)))
def root(i):
    while parent[i] != i:
        parent[i] = parent[parent[i]]; i = parent[i]
    return i
first_email, first_phone = {}, {}
for i, row in enumerate(rows):
    email = row["email"].strip().lower()
    if email in first_email: parent[root(i)] = root(first_email[email])
    elif row["email"]: first_email[email] = i
    digits = re.sub(r"\D", "", row["phone"])
    if len(digits) >= 9:
        phone = digits[-9:]
        if phone in first_phone: parent[root(i)] = root(first_phone[phone])
        else: first_phone[phone] = i
groups = {}
for i, row in enumerate(rows): groups.setdefault(root(i), []).append(int(row["id"]))
expected = sorted((sorted(ids) for ids in groups.values() if len(ids) > 1), key=lambda ids: ids[0])
with open(f"{judge}/expected-groups.json", "w") as handle:
    json.dump(expected, handle)
