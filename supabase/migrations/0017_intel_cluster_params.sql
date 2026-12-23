-- 0017: game groups (HDBSCAN) parameters, chosen on the production embeddings (23 Dec 2026).
-- Default settings gave 3 groups, one holding 892 of 1208 games. Description embeddings have weak
-- density structure: every setting tried either merges most games or leaves most as "unlike any
-- group". Chosen: PCA to 15 whitened components, min_cluster_size 6, min_samples 2, at most 80
-- games per group: 39 groups, 417 games grouped, mean store-genre purity 0.54 (docs/INTELLIGENCE.md).
begin;
insert into intel_config (key, value, description) values
    ('cluster_pca_components', 15, 'Dimensions kept by PCA before HDBSCAN'),
    ('cluster_whiten', 1, '1 = whiten PCA components before HDBSCAN'),
    ('cluster_max_size', 80, 'HDBSCAN max_cluster_size: larger groups are split')
on conflict (key) do nothing;
update intel_config set value = 6 where key = 'cluster_min_size' and value = 8;
update intel_config set value = 2 where key = 'cluster_min_samples' and value = 4;
commit;
