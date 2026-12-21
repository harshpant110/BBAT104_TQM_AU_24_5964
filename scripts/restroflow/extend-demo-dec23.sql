-- RestroFlow additive, idempotent demo data extension through 2026-12-23.
-- Strictly non-destructive:
--   * Never deletes or resets any existing record.
--   * Uses deterministic IDs and ON CONFLICT DO NOTHING / NOT EXISTS checks.
--   * Leaves Owner exempt from attendance.
--   * Marks new entries clearly as DEMO.
--   * Does NOT fabricate unverified dish allergen claims.
--   * Does NOT invent GST on an unregistered branch (reads current branch status).

BEGIN;

DO $$
DECLARE
  v_branch_id   text;
  v_gst_active  boolean;
  v_owner_id    text;
  v_mgr_id      text;
  v_cashier_id  text;
  v_waiter_id   text;
  v_chef_id     text;
  v_kitchen_id  text;
  v_station_id  text;
  v_day         date;
  v_staff       record;
  v_shift_start timestamp;
  v_shift_end   timestamp;
  v_order_idx   int;
  v_ord_id      text;
  v_ord_num     text;
  v_item_1      record;
  v_item_2      record;
  v_table_id    text;
  v_cust_id     text;
  v_sub         numeric(12,2);
  v_tax         numeric(12,2);
  v_total       numeric(12,2);
  v_method      "PaymentMethod";
  v_ord_type    "OrderType";
  v_status      "OrderStatus";
  v_kot_id      text;
  v_oi1_id      text;
  v_oi2_id      text;
  v_created_at  timestamp;
  v_billed_at   timestamp;
  v_ing         record;
  v_cs_id       text;
  v_is_today    boolean;
BEGIN
  SELECT id,
         ("gstRegistrationStatus" = 'REGISTERED' AND "gstRegistrationType" = 'REGULAR')
    INTO v_branch_id, v_gst_active
    FROM branches
   WHERE "isPrimary" = true AND "isActive" = true
   ORDER BY "createdAt" ASC
   LIMIT 1;

  IF v_branch_id IS NULL THEN
    RAISE EXCEPTION 'No active primary branch found';
  END IF;

  SELECT u.id INTO v_owner_id   FROM users u JOIN roles r ON r.id = u."roleId" WHERE r.name = 'OWNER' AND u."isActive" = true LIMIT 1;
  SELECT u.id INTO v_mgr_id     FROM users u JOIN roles r ON r.id = u."roleId" WHERE r.name = 'RESTAURANT_MANAGER' AND u."isActive" = true LIMIT 1;
  SELECT u.id INTO v_cashier_id FROM users u JOIN roles r ON r.id = u."roleId" WHERE r.name = 'CASHIER' AND u."isActive" = true LIMIT 1;
  SELECT u.id INTO v_waiter_id  FROM users u JOIN roles r ON r.id = u."roleId" WHERE r.name = 'WAITER' AND u."isActive" = true LIMIT 1;
  SELECT u.id INTO v_chef_id    FROM users u JOIN roles r ON r.id = u."roleId" WHERE r.name = 'CHEF' AND u."isActive" = true LIMIT 1;
  SELECT u.id INTO v_kitchen_id FROM users u JOIN roles r ON r.id = u."roleId" WHERE r.name = 'KITCHEN_STAFF' AND u."isActive" = true LIMIT 1;
  SELECT id   INTO v_station_id FROM kitchen_stations WHERE "branchId" = v_branch_id ORDER BY "name" ASC LIMIT 1;

  -- 1. Allergen catalog template (enabled, standard 14 allergens, clearly labelled DEMO template;
  --    no dish allergen claims are fabricated).
  INSERT INTO allergen_configs ("branchId", enabled, version, catalog, reference, "updatedAt")
  VALUES (
    v_branch_id,
    true,
    'demo-template-v1',
    '[
      {"code":"gluten","name":"Cereals containing gluten"},
      {"code":"milk","name":"Milk & dairy"},
      {"code":"eggs","name":"Eggs"},
      {"code":"peanuts","name":"Peanuts"},
      {"code":"tree_nuts","name":"Tree nuts"},
      {"code":"soy","name":"Soybeans"},
      {"code":"fish","name":"Fish"},
      {"code":"crustaceans","name":"Crustaceans / shellfish"},
      {"code":"sesame","name":"Sesame seeds"},
      {"code":"mustard","name":"Mustard"},
      {"code":"celery","name":"Celery"},
      {"code":"sulphites","name":"Sulphur dioxide & sulphites"},
      {"code":"lupin","name":"Lupin"},
      {"code":"molluscs","name":"Molluscs"}
    ]'::jsonb,
    'DEMO template — review each dish with a food-safety professional before publishing',
    NOW()
  )
  ON CONFLICT ("branchId") DO NOTHING;

  -- 2. Staff attendance for 2026-12-18 through 2026-12-23 (Owner is exempt).
  FOR v_day IN SELECT generate_series('2026-12-18'::date, '2026-12-23'::date, '1 day'::interval)::date LOOP
    v_is_today := (v_day = '2026-12-21'::date);
    FOR v_staff IN
      SELECT u.id, r.name AS role_name
        FROM users u
        JOIN roles r ON r.id = u."roleId"
       WHERE u."isActive" = true
         AND r.name IN ('RESTAURANT_MANAGER','CASHIER','WAITER','CHEF','KITCHEN_STAFF')
    LOOP
      -- Skip if this staff member already has any attendance record on this local (Asia/Kolkata) day.
      IF NOT EXISTS (
        SELECT 1 FROM attendance a
         WHERE a."userId" = v_staff.id
           AND a."branchId" = v_branch_id
           AND (a."clockInAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = v_day
      ) THEN
        IF v_staff.role_name IN ('RESTAURANT_MANAGER','CASHIER','CHEF') THEN
          v_shift_start := (v_day::text || ' 10:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata' AT TIME ZONE 'UTC';
          v_shift_end   := (v_day::text || ' 19:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata' AT TIME ZONE 'UTC';
        ELSE
          v_shift_start := (v_day::text || ' 11:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata' AT TIME ZONE 'UTC';
          v_shift_end   := (v_day::text || ' 20:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata' AT TIME ZONE 'UTC';
        END IF;

        -- On 2026-12-21 keep staff without a shift today clocked in so live "Staff on shift" shows active team.
        IF v_is_today THEN
          INSERT INTO attendance (id, "branchId", "userId", "clockInAt", "clockOutAt", "breakMinutes", note, "clockInKey")
          VALUES (
            'demo-att-' || to_char(v_day, 'YYYYMMDD') || '-' || left(v_staff.id, 12),
            v_branch_id,
            v_staff.id,
            v_shift_start,
            NULL,
            0,
            'DEMO active shift',
            'demo-in-' || to_char(v_day, 'YYYYMMDD') || '-' || left(v_staff.id, 12)
          )
          ON CONFLICT DO NOTHING;
        ELSE
          INSERT INTO attendance (id, "branchId", "userId", "clockInAt", "clockOutAt", "breakMinutes", note, "clockInKey", "clockOutKey")
          VALUES (
            'demo-att-' || to_char(v_day, 'YYYYMMDD') || '-' || left(v_staff.id, 12),
            v_branch_id,
            v_staff.id,
            v_shift_start,
            v_shift_end,
            30,
            'DEMO shift',
            'demo-in-' || to_char(v_day, 'YYYYMMDD') || '-' || left(v_staff.id, 12),
            'demo-out-' || to_char(v_day, 'YYYYMMDD') || '-' || left(v_staff.id, 12)
          )
          ON CONFLICT DO NOTHING;
        END IF;
      END IF;
    END LOOP;
  END LOOP;

  -- 3. Approved cashier till shifts for 2026-12-19, 20, 22, 23 (never touching 2026-12-21's open shift).
  IF v_cashier_id IS NOT NULL THEN
    FOR v_day IN SELECT unnest(ARRAY['2026-12-19','2026-12-20','2026-12-22','2026-12-23']::date[]) LOOP
      IF NOT EXISTS (
        SELECT 1 FROM cashier_shifts cs
         WHERE cs."branchId" = v_branch_id
           AND cs."cashierId" = v_cashier_id
           AND (cs."openedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = v_day
      ) THEN
        v_cs_id := 'demo-cs-' || to_char(v_day, 'YYYYMMDD');
        INSERT INTO cashier_shifts (id, "branchId", "cashierId", status, "openingFloat", "openedAt", "closedAt", "createdAt", "updatedAt")
        VALUES (
          v_cs_id,
          v_branch_id,
          v_cashier_id,
          'APPROVED',
          3000.00,
          (v_day::text || ' 10:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata' AT TIME ZONE 'UTC',
          (v_day::text || ' 22:30:00')::timestamp AT TIME ZONE 'Asia/Kolkata' AT TIME ZONE 'UTC',
          (v_day::text || ' 10:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata' AT TIME ZONE 'UTC',
          (v_day::text || ' 22:30:00')::timestamp AT TIME ZONE 'Asia/Kolkata' AT TIME ZONE 'UTC'
        )
        ON CONFLICT (id) DO NOTHING;
      END IF;
    END LOOP;
  END IF;

  -- 4. Orders, order items, KOTs, payments, and expenses for 2026-12-19 through 2026-12-23.
  FOR v_day IN SELECT generate_series('2026-12-19'::date, '2026-12-23'::date, '1 day'::interval)::date LOOP
    -- Waste log (1 entry per day, deterministic ID).
    SELECT id, "costPerUnit" INTO v_ing FROM ingredients WHERE "branchId" = v_branch_id ORDER BY name OFFSET (EXTRACT(DAY FROM v_day)::int % 10) LIMIT 1;
    IF v_ing.id IS NOT NULL AND v_chef_id IS NOT NULL THEN
      INSERT INTO waste_logs (id, "branchId", "ingredientId", quantity, reason, "unitCostAtWaste", notes, "createdById", "createdAt")
      VALUES (
        'demo-waste-' || to_char(v_day, 'YYYYMMDD'),
        v_branch_id,
        v_ing.id,
        0.250,
        'PREP_TRIM',
        v_ing."costPerUnit",
        'DEMO prep trim recorded during kitchen service',
        v_chef_id,
        (v_day::text || ' 21:15:00')::timestamp AT TIME ZONE 'Asia/Kolkata' AT TIME ZONE 'UTC'
      )
      ON CONFLICT (id) DO NOTHING;
    END IF;

    -- Daily expense (1 entry per day).
    IF v_mgr_id IS NOT NULL THEN
      INSERT INTO expenses (id, "branchId", "spentOn", category, amount, note, "createdById", "createdAt", "paidFromCash", status, "decidedAt", "decidedById")
      VALUES (
        'demo-exp-' || to_char(v_day, 'YYYYMMDD'),
        v_branch_id,
        v_day,
        'SUPPLIES',
        1250.00,
        'DEMO daily fresh produce & dairy purchase',
        v_mgr_id,
        (v_day::text || ' 09:30:00')::timestamp AT TIME ZONE 'Asia/Kolkata' AT TIME ZONE 'UTC',
        false,
        'APPROVED',
        (v_day::text || ' 10:15:00')::timestamp AT TIME ZONE 'Asia/Kolkata' AT TIME ZONE 'UTC',
        COALESCE(v_owner_id, v_mgr_id)
      )
      ON CONFLICT (id) DO NOTHING;
    END IF;

    -- 8 orders per day across lunch & dinner.
    FOR v_order_idx IN 1..8 LOOP
      v_ord_id := 'demo-ord-' || to_char(v_day, 'YYYYMMDD') || '-' || lpad(v_order_idx::text, 2, '0');
      IF EXISTS (SELECT 1 FROM orders WHERE id = v_ord_id) THEN
        CONTINUE;
      END IF;

      v_ord_num := 'D' || to_char(v_day, 'YYYYMMDD') || '-' || lpad(v_order_idx::text, 2, '0');
      v_created_at := ((v_day::text || ' ' || lpad((12 + v_order_idx)::text, 2, '0') || ':' || lpad(((v_order_idx * 7) % 50)::text, 2, '0') || ':00')::timestamp) AT TIME ZONE 'Asia/Kolkata' AT TIME ZONE 'UTC';
      v_billed_at := v_created_at + interval '42 minutes';

      SELECT id, name, price, "taxRatePercent", "hsnSacCode", "gstTreatment"
        INTO v_item_1 FROM menu_items WHERE "branchId" = v_branch_id AND "isActive" = true
        ORDER BY name OFFSET ((EXTRACT(DAY FROM v_day)::int * 3 + v_order_idx) % 40) LIMIT 1;
      SELECT id, name, price, "taxRatePercent", "hsnSacCode", "gstTreatment"
        INTO v_item_2 FROM menu_items WHERE "branchId" = v_branch_id AND "isActive" = true
        ORDER BY name OFFSET ((EXTRACT(DAY FROM v_day)::int * 5 + v_order_idx + 7) % 40) LIMIT 1;

      SELECT t.id INTO v_table_id FROM tables t JOIN floors f ON f.id = t."floorId" WHERE f."branchId" = v_branch_id ORDER BY t.number OFFSET (v_order_idx % 10) LIMIT 1;
      SELECT id INTO v_cust_id FROM customers WHERE "branchId" = v_branch_id ORDER BY "createdAt" OFFSET ((EXTRACT(DAY FROM v_day)::int + v_order_idx) % 20) LIMIT 1;

      v_ord_type := CASE WHEN v_order_idx IN (3, 7) THEN 'TAKEAWAY'::"OrderType" ELSE 'DINE_IN'::"OrderType" END;
      IF v_ord_type = 'TAKEAWAY' THEN v_table_id := NULL; END IF;

      -- Mix of paid, open/awaiting-billing (on Dec 21 & Dec 23), and one cancelled order.
      IF v_day = '2026-12-23'::date AND v_order_idx >= 7 THEN
        v_status := 'OPEN';
      ELSIF v_day = '2026-12-21'::date AND v_order_idx >= 7 THEN
        v_status := 'OPEN';
      ELSIF v_order_idx = 6 AND v_day IN ('2026-12-20'::date, '2026-12-22'::date) THEN
        v_status := 'CANCELLED';
      ELSE
        v_status := 'PAID';
      END IF;

      v_sub := round((v_item_1.price * 2 + v_item_2.price)::numeric, 2);
      v_tax := 0.00;
      IF v_gst_active THEN
        v_tax := round((v_sub * 0.05 / 1.05)::numeric, 2);
      END IF;
      v_total := v_sub;

      v_method := CASE (v_order_idx % 3)
        WHEN 0 THEN 'UPI'::"PaymentMethod"
        WHEN 1 THEN 'CARD'::"PaymentMethod"
        ELSE 'CASH'::"PaymentMethod"
      END;

      INSERT INTO orders (
        id, "branchId", "orderNumber", type, status, "tableId", "guestCount",
        "customerId", "createdById", "waiterId", subtotal, "discountAmount", "taxAmount",
        "tipAmount", "totalAmount", "notes", "billedAt", "createdAt", "updatedAt",
        "billRequestedAt", "billRequestedById", "acceptance",
        "cancelReason", "cancelledAt", "cancelledById"
      ) VALUES (
        v_ord_id,
        v_branch_id,
        v_ord_num,
        v_ord_type,
        v_status,
        v_table_id,
        CASE WHEN v_ord_type = 'DINE_IN' THEN (2 + (v_order_idx % 4)) ELSE NULL END,
        CASE WHEN v_order_idx % 2 = 0 THEN v_cust_id ELSE NULL END,
        COALESCE(v_waiter_id, v_cashier_id, v_mgr_id),
        CASE WHEN v_ord_type = 'DINE_IN' THEN v_waiter_id ELSE NULL END,
        v_sub,
        0.00,
        v_tax,
        0.00,
        v_total,
        'DEMO order (Dec 19–23 extension)',
        CASE WHEN v_status = 'PAID' THEN v_billed_at ELSE NULL END,
        v_created_at,
        COALESCE(CASE WHEN v_status = 'PAID' THEN v_billed_at ELSE NULL END, v_created_at),
        CASE WHEN v_status = 'OPEN' THEN v_created_at + interval '30 minutes' ELSE NULL END,
        CASE WHEN v_status = 'OPEN' THEN COALESCE(v_waiter_id, v_mgr_id) ELSE NULL END,
        'ACCEPTED',
        CASE WHEN v_status = 'CANCELLED' THEN 'DEMO guest changed plans before cooking' ELSE NULL END,
        CASE WHEN v_status = 'CANCELLED' THEN v_created_at + interval '10 minutes' ELSE NULL END,
        CASE WHEN v_status = 'CANCELLED' THEN COALESCE(v_mgr_id, v_cashier_id) ELSE NULL END
      )
      ON CONFLICT (id) DO NOTHING;

      v_oi1_id := v_ord_id || '-i1';
      v_oi2_id := v_ord_id || '-i2';

      INSERT INTO order_items (
        id, "orderId", "menuItemId", "nameSnapshot", "unitPriceSnapshot", "taxRateSnapshot",
        quantity, "lineTotal", status, "hsnSacSnapshot", "gstTreatmentSnapshot"
      ) VALUES (
        v_oi1_id, v_ord_id, v_item_1.id, v_item_1.name, v_item_1.price,
        CASE WHEN v_gst_active THEN v_item_1."taxRatePercent" ELSE 0 END,
        2, round((v_item_1.price * 2)::numeric, 2),
        CASE WHEN v_status = 'OPEN' AND v_order_idx = 8 THEN 'PREPARING'::"KotItemStatus"
             WHEN v_status = 'CANCELLED' THEN 'NEW'::"KotItemStatus"
             ELSE 'SERVED'::"KotItemStatus" END,
        v_item_1."hsnSacCode", v_item_1."gstTreatment"
      ) ON CONFLICT (id) DO NOTHING;

      INSERT INTO order_items (
        id, "orderId", "menuItemId", "nameSnapshot", "unitPriceSnapshot", "taxRateSnapshot",
        quantity, "lineTotal", status, "hsnSacSnapshot", "gstTreatmentSnapshot"
      ) VALUES (
        v_oi2_id, v_ord_id, v_item_2.id, v_item_2.name, v_item_2.price,
        CASE WHEN v_gst_active THEN v_item_2."taxRatePercent" ELSE 0 END,
        1, round(v_item_2.price::numeric, 2),
        CASE WHEN v_status = 'OPEN' AND v_order_idx = 8 THEN 'PREPARING'::"KotItemStatus"
             WHEN v_status = 'CANCELLED' THEN 'NEW'::"KotItemStatus"
             ELSE 'SERVED'::"KotItemStatus" END,
        v_item_2."hsnSacCode", v_item_2."gstTreatment"
      ) ON CONFLICT (id) DO NOTHING;

      -- Kitchen ticket (KOT)
      v_kot_id := v_ord_id || '-k1';
      INSERT INTO kots (
        id, "orderId", "stationId", "ticketNumber", status, "createdAt",
        "acceptedAt", "readyAt", "servedAt"
      ) VALUES (
        v_kot_id, v_ord_id, v_station_id, v_ord_num || '-K1',
        CASE WHEN v_status = 'OPEN' AND v_order_idx = 8 THEN 'PREPARING'::"KotStatus"
             WHEN v_status = 'OPEN' AND v_order_idx = 7 THEN 'READY'::"KotStatus"
             WHEN v_status = 'CANCELLED' THEN 'CANCELLED'::"KotStatus"
             ELSE 'SERVED'::"KotStatus" END,
        v_created_at,
        v_created_at + interval '2 minutes',
        CASE WHEN v_status = 'PAID' OR (v_status = 'OPEN' AND v_order_idx = 7) THEN v_created_at + interval '18 minutes' ELSE NULL END,
        CASE WHEN v_status = 'PAID' THEN v_created_at + interval '22 minutes' ELSE NULL END
      ) ON CONFLICT (id) DO NOTHING;

      INSERT INTO kot_items (id, "kotId", "orderItemId", status)
      VALUES (v_kot_id || '-1', v_kot_id, v_oi1_id, CASE WHEN v_status = 'OPEN' AND v_order_idx = 8 THEN 'PREPARING'::"KotItemStatus" ELSE 'SERVED'::"KotItemStatus" END),
             (v_kot_id || '-2', v_kot_id, v_oi2_id, CASE WHEN v_status = 'OPEN' AND v_order_idx = 8 THEN 'PREPARING'::"KotItemStatus" ELSE 'SERVED'::"KotItemStatus" END)
      ON CONFLICT (id) DO NOTHING;

      -- Payments: full payment on PAID orders; partial payment on Dec 21 order #7 so outstanding/part-paid bills show up.
      IF v_status = 'PAID' THEN
        INSERT INTO payments (id, "orderId", method, amount, "createdById", "createdAt")
        VALUES (v_ord_id || '-p1', v_ord_id, v_method, v_total, COALESCE(v_cashier_id, v_mgr_id), v_billed_at)
        ON CONFLICT (id) DO NOTHING;
      ELSIF v_status = 'OPEN' AND v_order_idx = 7 THEN
        INSERT INTO payments (id, "orderId", method, amount, "createdById", "createdAt")
        VALUES (v_ord_id || '-p1', v_ord_id, 'UPI', round((v_total * 0.4)::numeric, 2), COALESCE(v_cashier_id, v_mgr_id), v_created_at + interval '25 minutes')
        ON CONFLICT (id) DO NOTHING;
      END IF;
    END LOOP;
  END LOOP;
END $$;

COMMIT;
