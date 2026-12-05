-- Réduction du bruit des alertes Courses (5 décembre 2026).
--
-- Constat en production : plus de 360 alertes non lues, dont la quasi-totalité
-- n'appelle aucune action :
--   * COURSE_PAYMENT_RECEIVED / COURSE_COMPLETED : informent l'utilisateur
--     d'un événement qu'il vient lui-même de saisir ;
--   * COURSE_BUDGET_EXCEEDED : se déclenchait sur toute Course SANS budget
--     prévisionnel (budget = 0, donc la moindre dépense le « dépasse »), et
--     était relancée par le planificateur quotidien.
--
-- 1. Les deux règles purement informatives sont désactivées (réactivables
--    depuis Paramètres > Alertes, rien n'est supprimé).
-- 2. Les alertes informatives encore non lues passent en « lu ».
-- 3. Le dépassement de budget n'est signalé que si un budget > 0 existe.
-- 4. Les alertes de dépassement ouvertes sur des Courses sans budget sont
--    résolues.

UPDATE public.notification_alert_rules
SET enabled = false
WHERE alert_type IN ('COURSE_PAYMENT_RECEIVED', 'COURSE_COMPLETED')
  AND enabled;

UPDATE public.notifications
SET status = 'READ', lu = true, read_at = COALESCE(read_at, now()), updated_at = now()
WHERE type IN ('COURSE_PAYMENT_RECEIVED', 'COURSE_COMPLETED')
  AND status = 'UNREAD';

CREATE OR REPLACE FUNCTION public._internal_refresh_transport_course_budget_notification(p_mission_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $internal_refresh_transport_course_budget_notification$
DECLARE
  v_budget numeric := 0;
  v_expenses numeric := 0;
BEGIN
  SELECT COALESCE(sum(planned_amount), 0)
  INTO v_budget
  FROM public.transport_mission_budget_lines
  WHERE mission_id = p_mission_id;

  SELECT COALESCE(sum(amount), 0)
  INTO v_expenses
  FROM public.transport_mission_expenses
  WHERE mission_id = p_mission_id
    AND status = 'PAID';

  -- Sans budget prévisionnel, il n'y a rien à dépasser.
  IF v_budget > 0 AND v_expenses > v_budget THEN
    RETURN public._internal_create_transport_course_notification(
      'COURSE_BUDGET_EXCEEDED',
      'Budget de Course dépassé',
      'Les dépenses validées de cette Course dépassent son budget prévisionnel.',
      'COURSE_BUDGET_EXCEEDED:' || p_mission_id,
      p_mission_id
    );
  END IF;

  UPDATE public.notifications n
  SET status = 'RESOLVED', resolved_at = now()
  FROM public.notification_transport_mission_links link
  WHERE link.notification_id = n.id
    AND link.mission_id = p_mission_id
    AND n.type = 'COURSE_BUDGET_EXCEEDED'
    AND n.status IN ('UNREAD', 'READ', 'SNOOZED');
  RETURN 0;
END;
$internal_refresh_transport_course_budget_notification$;

REVOKE EXECUTE ON FUNCTION public._internal_refresh_transport_course_budget_notification(uuid) FROM PUBLIC, authenticated, anon;

UPDATE public.notifications n
SET status = 'RESOLVED', resolved_at = now(), updated_at = now()
FROM public.notification_transport_mission_links link
WHERE link.notification_id = n.id
  AND n.type = 'COURSE_BUDGET_EXCEEDED'
  AND n.status IN ('UNREAD', 'READ', 'SNOOZED')
  AND COALESCE((
    SELECT sum(line.planned_amount)
    FROM public.transport_mission_budget_lines line
    WHERE line.mission_id = link.mission_id
  ), 0) <= 0;
