# frozen_string_literal: true

threads_count = Integer(ENV.fetch("RAILS_MAX_THREADS", 3))
threads threads_count, threads_count

port ENV.fetch("PORT", 3000)
persistent_timeout Integer(ENV.fetch("PUMA_PERSISTENT_TIMEOUT", 65))

wc = ENV["WEB_CONCURRENCY"].to_s.strip
if !wc.empty? && wc != "0" && wc != "1"
  workers wc == "auto" ? :auto : Integer(wc)
  preload_app!
  before_fork do
    ActiveRecord::Base.connection_pool.disconnect! if defined?(ActiveRecord)
  end
  on_worker_boot do
    ActiveRecord::Base.establish_connection if defined?(ActiveRecord)
  end
end

plugin :tmp_restart
plugin :solid_queue if ENV["SOLID_QUEUE_IN_PUMA"]
pidfile ENV["PIDFILE"] if ENV["PIDFILE"]
