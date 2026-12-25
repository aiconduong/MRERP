-- User 25/12/2026: who gave the stars is hidden. Notifications sent before that carry the giver's name in the title.
-- Safe to run again. The giver stays in rewards_domain_stargift.sender_id.
UPDATE dashboard_domain_notification n SET title = 'Bạn được tặng ' || g.amount || ' sao'
FROM rewards_domain_stargift g
WHERE n.target_type = 'star_gift' AND n.target_uuid = g.uuid AND n.title LIKE '% tặng bạn %';
